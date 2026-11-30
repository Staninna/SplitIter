// SQLite storage: accounts, devices and invites as plain tables; ledgers as an append-only event
// log, replayed into memory at start and kept current on every append.

import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  apply,
  type Context,
  deleteAgreed,
  DomainError,
  isActiveMember,
  type LedgerState,
  type NewEvent,
  type StoredEvent,
  validate,
} from "./domain";

// An argon2id hash of a random string, verified against when an email is unknown.
let dummyHash: string | null = null;
const DUMMY = () => (dummyHash ??= Bun.password.hashSync(crypto.randomUUID(), { algorithm: "argon2id" }));

export interface User {
  id: string;
  name: string;
  email: string | null;
  /** A sign-in name next to or instead of the email, lower case, see [normAlias]. */
  alias: string | null;
  has_password: boolean;
  /** Saw the first-run tour, or skipped it: the app and the website show it once per account. */
  tour_seen: boolean;
  iban: string | null;
  locale: string | null;
  admin: boolean;
  disabled: boolean;
  created_at: string;
}

export interface Device {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

/** A group of accounts an admin keeps. People see only accounts that share a group with them. */
export interface Group {
  id: string;
  name: string;
  created_at: string;
  users: { id: string; name: string }[];
}

/**
 * An account's colour, the same on the website and every device: the default theme, a seed colour
 * (six hex digits), or phone colours, the full light and dark role maps a phone read from its
 * wallpaper.
 */
export type Colour =
  | { mode: "default" }
  | { mode: "seed"; accent: string }
  | { mode: "system"; light: Record<string, string>; dark: Record<string, string>; device: string | null };

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  iban TEXT,
  locale TEXT,
  admin INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  ledger TEXT NOT NULL,
  user TEXT NOT NULL,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_ledger ON events(ledger, seq);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'the event log is append-only'); END;
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  ledger TEXT NOT NULL,
  user_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rates (
  date TEXT NOT NULL,
  currency TEXT NOT NULL,
  rate TEXT NOT NULL,
  PRIMARY KEY (date, currency)
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * An alias as stored: trimmed and lower case, 3 to 32 of `a-z 0-9 . _ -`, starting with a letter
 * or digit. It never holds an `@`, so a sign-in name with one is an email and without one an
 * alias. Null when the input doesn't qualify.
 */
export function normAlias(input: string): string | null {
  const a = input.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(a) ? a : null;
}

export const ALIAS_RULE = "an alias has 3 to 32 characters: letters, digits, dots, dashes and underscores, starting with a letter or digit";

export const newId = () => crypto.randomUUID();
/**
 * Where an account stands: invited until the person has joined (has a password), and disabled
 * whatever else holds.
 */
export type Status = "invited" | "joined" | "disabled";
export const statusOf = (u: User): Status => (u.disabled ? "disabled" : u.has_password ? "joined" : "invited");

/** The end date of an invite, which has none. */
const NEVER = "9999-12-31T23:59:59.999Z";
export const now = () => new Date().toISOString();

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

/** A UUID-shaped ID derived from a string, for events the server makes itself. */
export function derivedId(seed: string): string {
  const h = new Bun.CryptoHasher("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

type Listener = (ledger: string, ev: StoredEvent) => void;

export class Store {
  db: Database;
  ledgers = new Map<string, LedgerState>();
  private listeners: Listener[] = [];

  constructor(public dataDir: string) {
    mkdirSync(join(dataDir, "photos"), { recursive: true });
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    this.db = new Database(join(dataDir, "splititer.sqlite"), { create: true, strict: true });
    this.db.exec(SCHEMA);
    this.migrate();
    this.replayAll();
  }

  /** Adds columns that came after the first release. Each step is safe to run again. */
  private migrate() {
    const cols = new Set((this.db.query("PRAGMA table_info(users)").all() as any[]).map((c) => c.name));
    if (!cols.has("email")) this.db.exec("ALTER TABLE users ADD COLUMN email TEXT");
    if (!cols.has("password_hash")) this.db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT");
    const inv = new Set((this.db.query("PRAGMA table_info(invites)").all() as any[]).map((c) => c.name));
    if (!inv.has("purpose")) this.db.exec("ALTER TABLE invites ADD COLUMN purpose TEXT NOT NULL DEFAULT 'pair'");
    // An invite for an account that has not joined keeps its token, so an admin can show the same
    // link and code again, and says which admin made it. Older invites have neither.
    if (!inv.has("token")) this.db.exec("ALTER TABLE invites ADD COLUMN token TEXT");
    if (!inv.has("invited_by")) this.db.exec("ALTER TABLE invites ADD COLUMN invited_by TEXT");
    // devices.accent held a colour per device in 0.2; the colour moved to the account below. The
    // column stays, unused, so the table needn't be rebuilt.
    const dev = new Set((this.db.query("PRAGMA table_info(devices)").all() as any[]).map((c) => c.name));
    if (!dev.has("accent")) this.db.exec("ALTER TABLE devices ADD COLUMN accent TEXT");
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL");
    // An alias to sign in with, next to or instead of the email. Accounts start without one.
    if (!cols.has("alias")) this.db.exec("ALTER TABLE users ADD COLUMN alias TEXT");
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_alias ON users(alias) WHERE alias IS NOT NULL");
    if (!cols.has("accent")) {
      // One colour per account: a seed (accent) or uploaded wallpaper roles (system_colours, JSON
      // {light, dark}) from system_device. Each account starts with the accent of its most
      // recently seen device that had one.
      this.db.transaction(() => {
        this.db.exec("ALTER TABLE users ADD COLUMN accent TEXT");
        this.db.exec("ALTER TABLE users ADD COLUMN system_colours TEXT");
        this.db.exec("ALTER TABLE users ADD COLUMN system_device TEXT");
        this.db.exec(`UPDATE users SET accent = (
          SELECT d.accent FROM devices d WHERE d.user_id = users.id AND d.accent IS NOT NULL
          ORDER BY COALESCE(d.last_seen_at, d.created_at) DESC LIMIT 1)`);
      })();
    }
    if (!cols.has("colour_mode")) {
      // Phone colours stay stored while a seed is in use, so either side can switch back to them.
      // colour_mode says which one shows: 'seed' (accent, or the default when it is null) or
      // 'system'. Before, storing one wiped the other, so the stored one is the one in use.
      this.db.transaction(() => {
        this.db.exec("ALTER TABLE users ADD COLUMN colour_mode TEXT NOT NULL DEFAULT 'seed'");
        this.db.exec("UPDATE users SET colour_mode = 'system' WHERE system_colours IS NOT NULL");
      })();
    }
    // When the account saw or skipped the first-run tour; null shows it on the next home screen.
    // Accounts from before 0.5 start without it, so everyone sees the tour once.
    if (!cols.has("tour_seen_at")) this.db.exec("ALTER TABLE users ADD COLUMN tour_seen_at TEXT");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_group_members (
        group_id TEXT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY (group_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS user_group_members_user ON user_group_members(user_id);
    `);
  }

  private replayAll() {
    const rows = this.db.query("SELECT * FROM events ORDER BY seq").all() as any[];
    for (const r of rows) {
      const ev = this.row(r);
      this.ledgers.set(ev.ledger, apply(this.ledgers.get(ev.ledger) ?? null, ev));
    }
  }

  private row(r: any): StoredEvent {
    return { seq: r.seq, id: r.id, ledger: r.ledger, user: r.user, at: r.at, type: r.type, data: JSON.parse(r.data) };
  }

  onEvent(fn: Listener) {
    this.listeners.push(fn);
  }

  // ---- users -------------------------------------------------------------------------------

  private userRow = (r: any): User => {
    const { password_hash, accent: _a, system_colours: _s, system_device: _d, colour_mode: _m, tour_seen_at, ...rest } = r;
    return {
      ...rest,
      email: r.email ?? null,
      alias: r.alias ?? null,
      has_password: !!password_hash,
      tour_seen: !!tour_seen_at,
      admin: !!r.admin,
      disabled: !!r.disabled,
    };
  };

  userByEmail(email: string): User | null {
    const r = this.db.query("SELECT * FROM users WHERE email = ?").get(email.trim().toLowerCase());
    return r ? this.userRow(r) : null;
  }

  userByAlias(alias: string): User | null {
    const r = this.db.query("SELECT * FROM users WHERE alias = ?").get(alias.trim().toLowerCase());
    return r ? this.userRow(r) : null;
  }

  /** The account behind a sign-in name: an email when it holds an `@`, an alias otherwise. */
  userByLogin(login: string): User | null {
    return login.includes("@") ? this.userByEmail(login) : this.userByAlias(login);
  }

  /** Sets the alias; null removes it. Throws when it breaks the rules or another account has it. */
  setAlias(id: string, alias: string | null) {
    const a = alias === null || alias.trim() === "" ? null : normAlias(alias);
    if (alias !== null && alias.trim() !== "" && a === null) throw new DomainError("invalid_alias", ALIAS_RULE);
    const other = a ? this.userByAlias(a) : null;
    if (other && other.id !== id) throw new DomainError("alias_taken", "another account has that alias", 409);
    this.db.query("UPDATE users SET alias = ? WHERE id = ?").run(a, id);
  }

  /**
   * Finishes setting up an account that has no password yet: a sign-in name and a password, both
   * checked before anything is saved. `email` counts only while the account has none, since an
   * admin's email stays; `alias` undefined keeps the current one, empty removes it. At least one
   * sign-in name must remain.
   */
  async finishSetup(id: string, input: { email?: string | null; alias?: string | null; password: string }) {
    const u = this.user(id);
    if (!u) throw new DomainError("not_found", "no such user", 404);
    if (u.has_password) throw new DomainError("already_set_up", "this account has a password already", 409);
    let email = u.email;
    if (!email && input.email?.trim()) {
      email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("invalid_email", "that email address is not valid");
      if (this.userByEmail(email)) throw new DomainError("email_taken", "another account has that email", 409);
    }
    let alias = u.alias;
    if (input.alias !== undefined) {
      alias = input.alias === null || input.alias.trim() === "" ? null : normAlias(input.alias);
      if (input.alias !== null && input.alias.trim() !== "" && alias === null) throw new DomainError("invalid_alias", ALIAS_RULE);
      const other = alias ? this.userByAlias(alias) : null;
      if (other && other.id !== id) throw new DomainError("alias_taken", "another account has that alias", 409);
    }
    if (!email && !alias) throw new DomainError("name_required", "choose an email or an alias to sign in with");
    if (input.password.length < 8 || input.password.length > 200)
      throw new DomainError("invalid_password", "a password needs 8 to 200 characters");
    this.db.query("UPDATE users SET email = ?, alias = ? WHERE id = ?").run(email, alias, id);
    await this.setPassword(id, input.password);
    return this.user(id)!;
  }

  /** Sets the sign-in email; null removes it. Throws when another account has it. */
  setEmail(id: string, email: string | null) {
    const e = email ? email.trim().toLowerCase() : null;
    if (e !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new DomainError("invalid", "that email address is not valid");
    const other = e ? this.userByEmail(e) : null;
    if (other && other.id !== id) throw new DomainError("exists", "another account has that email", 409);
    this.db.query("UPDATE users SET email = ? WHERE id = ?").run(e, id);
  }

  async setPassword(id: string, password: string | null) {
    if (password !== null && (password.length < 8 || password.length > 200))
      throw new DomainError("invalid", "a password needs 8 to 200 characters");
    const hash = password === null ? null : await Bun.password.hash(password, { algorithm: "argon2id" });
    const joining = hash !== null && !this.user(id)?.has_password;
    this.db.query("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, id);
    // A first password means the person has joined: their invite has done its work.
    if (joining) this.endInvites(id, "pair");
  }

  async checkPassword(id: string, password: string): Promise<boolean> {
    const r = this.db.query("SELECT password_hash FROM users WHERE id = ?").get(id) as any;
    if (!r?.password_hash) return false;
    return Bun.password.verify(password, r.password_hash);
  }

  /** Signs in with an email or alias and the password; returns a new device token, or null. */
  async login(login: string, password: string, deviceName: string): Promise<{ token: string; user: User; device: string } | null> {
    const u = this.userByLogin(login);
    if (!u || u.disabled || !(await this.checkPassword(u.id, password))) {
      // Spend similar time when the account doesn't exist, so timing doesn't reveal sign-in names.
      if (!u) await Bun.password.verify(password, DUMMY()).catch(() => false);
      return null;
    }
    return this.newDevice(u, deviceName);
  }

  private newDevice(user: User, deviceName: string) {
    const deviceToken = randomToken();
    const device = newId();
    this.db
      .query("INSERT INTO devices (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(device, user.id, deviceName.slice(0, 80) || "Device", hashToken(deviceToken), now());
    return { token: deviceToken, user, device };
  }

  user(id: string): User | null {
    const r = this.db.query("SELECT * FROM users WHERE id = ?").get(id);
    return r ? this.userRow(r) : null;
  }

  users(): User[] {
    return (this.db.query("SELECT * FROM users ORDER BY name COLLATE NOCASE").all() as any[]).map(this.userRow);
  }

  /** Every account as admins list them: invited first, then joined, then disabled, by name in each. */
  usersByStatus(): User[] {
    const rank: Record<Status, number> = { invited: 0, joined: 1, disabled: 2 };
    return this.users().sort((a, b) => rank[statusOf(a)] - rank[statusOf(b)]);
  }

  createUser(name: string, admin: boolean): User {
    const id = newId();
    this.db.query("INSERT INTO users (id, name, admin, created_at) VALUES (?, ?, ?, ?)").run(id, name, admin ? 1 : 0, now());
    return this.user(id)!;
  }

  updateUser(id: string, patch: Partial<Pick<User, "name" | "iban" | "locale" | "admin" | "disabled">>) {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (!["name", "iban", "locale", "admin", "disabled"].includes(k)) continue;
      const value = typeof v === "boolean" ? (v ? 1 : 0) : v;
      this.db.query(`UPDATE users SET ${k} = ? WHERE id = ?`).run(value as any, id);
    }
    if (patch.disabled) this.db.query("UPDATE devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(now(), id);
  }

  /** Marks the first-run tour as seen (or skipped), or shows it again on the next home screen. */
  setTourSeen(id: string, seen: boolean) {
    this.db.query("UPDATE users SET tour_seen_at = ? WHERE id = ?").run(seen ? now() : null, id);
  }

  ctx(): Context {
    return {
      userActive: (u) => {
        const x = this.user(u);
        return !!x && !x.disabled;
      },
      canPick: (actor, target) => this.canPick(actor, target),
      photoInLedger: (p, l) => !!this.db.query("SELECT 1 FROM photos WHERE id = ? AND ledger = ?").get(p, l),
    };
  }

  // ---- groups and who sees whom ------------------------------------------------------------

  groups(): Group[] {
    const rows = this.db.query("SELECT * FROM user_groups ORDER BY name COLLATE NOCASE").all() as any[];
    const members = this.db
      .query("SELECT m.group_id, u.id, u.name FROM user_group_members m JOIN users u ON u.id = m.user_id ORDER BY u.name COLLATE NOCASE")
      .all() as any[];
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      created_at: g.created_at,
      users: members.filter((m) => m.group_id === g.id).map((m) => ({ id: m.id, name: m.name })),
    }));
  }

  group(id: string): Group | null {
    return this.groups().find((g) => g.id === id) ?? null;
  }

  /** The groups one account is in, by name. */
  groupsOf(userId: string): { id: string; name: string }[] {
    return this.db
      .query(
        "SELECT g.id, g.name FROM user_groups g JOIN user_group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.name COLLATE NOCASE",
      )
      .all(userId) as { id: string; name: string }[];
  }

  createGroup(name: string): Group {
    const id = newId();
    this.db.query("INSERT INTO user_groups (id, name, created_at) VALUES (?, ?, ?)").run(id, name, now());
    return this.group(id)!;
  }

  renameGroup(id: string, name: string): boolean {
    return this.db.query("UPDATE user_groups SET name = ? WHERE id = ?").run(name, id).changes > 0;
  }

  deleteGroup(id: string): boolean {
    return this.db.query("DELETE FROM user_groups WHERE id = ?").run(id).changes > 0;
  }

  addToGroup(groupId: string, userId: string) {
    this.db.query("INSERT OR IGNORE INTO user_group_members (group_id, user_id) VALUES (?, ?)").run(groupId, userId);
  }

  removeFromGroup(groupId: string, userId: string) {
    this.db.query("DELETE FROM user_group_members WHERE group_id = ? AND user_id = ?").run(groupId, userId);
  }

  /**
   * Whether `actor` may pick `target` as a new ledger member: admins pick anyone, everyone else
   * only accounts that share a group with them. Existing members stay where they are either way.
   */
  canPick(actor: string, target: string): boolean {
    if (actor === target) return true;
    if (this.user(actor)?.admin) return true;
    return !!this.db
      .query("SELECT 1 FROM user_group_members a JOIN user_group_members b ON a.group_id = b.group_id WHERE a.user_id = ? AND b.user_id = ?")
      .get(actor, target);
  }

  /** The active accounts, other than `actor`, that `actor` may add to a ledger. */
  pickable(actor: string): User[] {
    return this.users().filter((u) => !u.disabled && u.id !== actor && this.canPick(actor, u.id));
  }

  // ---- the account's colour ----------------------------------------------------------------

  /** The colour the account shows now. */
  colour(userId: string): Colour {
    const r = this.db.query("SELECT accent, system_colours, system_device, colour_mode FROM users WHERE id = ?").get(userId) as any;
    if (r?.colour_mode === "system" && r.system_colours) {
      const { light, dark } = JSON.parse(r.system_colours);
      return { mode: "system", light, dark, device: r.system_device ?? null };
    }
    return r?.accent ? { mode: "seed", accent: r.accent } : { mode: "default" };
  }

  /** The seed the account keeps, also while phone colours show; null for the default. */
  seed(userId: string): string | null {
    return ((this.db.query("SELECT accent FROM users WHERE id = ?").get(userId) as any)?.accent as string) ?? null;
  }

  /**
   * The phone colours the account keeps, used or not: the device that sent them and their light
   * primary, for a swatch. Null when no phone sent any.
   */
  phoneColours(userId: string): { device: string | null; primary: string } | null {
    const r = this.db.query("SELECT system_colours, system_device FROM users WHERE id = ?").get(userId) as any;
    if (!r?.system_colours) return null;
    return { device: r.system_device ?? null, primary: JSON.parse(r.system_colours).light?.primary ?? "#000000" };
  }

  /** Shows a seed colour (six hex digits, checked by the caller); null is the default. Phone colours stay stored. */
  setSeed(userId: string, accent: string | null) {
    this.db.query("UPDATE users SET accent = ?, colour_mode = 'seed' WHERE id = ?").run(accent, userId);
  }

  /**
   * Stores the wallpaper role maps (checked by the caller) a phone sent. `select` true shows them;
   * "auto" shows them only when the account has no colour of its own yet: no seed and no phone
   * colours before these. Otherwise the colour in use stays.
   */
  setSystemColours(userId: string, light: Record<string, string>, dark: Record<string, string>, deviceId: string, select: true | "auto" = true) {
    const r = this.db.query("SELECT accent, system_colours FROM users WHERE id = ?").get(userId) as any;
    const show = select === true || (!r?.accent && !r?.system_colours);
    this.db
      .query(`UPDATE users SET system_colours = ?, system_device = ?${show ? ", colour_mode = 'system'" : ""} WHERE id = ?`)
      .run(JSON.stringify({ light, dark }), deviceId, userId);
  }

  /** Shows the stored phone colours again. False when no phone sent any. */
  selectSystemColours(userId: string): boolean {
    return this.db.query("UPDATE users SET colour_mode = 'system' WHERE id = ? AND system_colours IS NOT NULL").run(userId).changes > 0;
  }

  /** A device's name even after it was revoked, to say where system colours came from. */
  deviceName(id: string): string | null {
    return ((this.db.query("SELECT name FROM devices WHERE id = ?").get(id) as any)?.name as string) ?? null;
  }

  // ---- invites and devices -----------------------------------------------------------------

  /**
   * A link token. "reset" links let the person choose a new password (and sign that device in);
   * single use, 48 hours. "pair" links sign a device in, and depend on the account:
   *
   * - An **invite**, for an account that has not joined (no password): no end date, and any number
   *   of devices may use it until the person has joined. The token is kept, so admins can show the
   *   same link again; `by` is the admin who made it.
   * - A **device link**, for an account that has joined: single use, 1 day.
   *
   * A new link ends any unused one of the same kind.
   */
  createInvite(userId: string, purpose: "pair" | "reset" = "pair", by: string | null = null): string {
    const token = randomToken();
    const invite = purpose === "pair" && !this.user(userId)?.has_password;
    const expires = invite ? NEVER : new Date(Date.now() + (purpose === "reset" ? 48 : 24) * 3600_000).toISOString();
    this.endInvites(userId, purpose);
    this.db
      .query("INSERT INTO invites (token_hash, user_id, created_at, expires_at, purpose, token, invited_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(hashToken(token), userId, now(), expires, purpose, invite ? token : null, invite ? by : null);
    return token;
  }

  /** When a link ends; null for an invite, which doesn't. */
  linkExpires(token: string): string | null {
    const r = this.db.query("SELECT expires_at FROM invites WHERE token_hash = ?").get(hashToken(token)) as any;
    return !r || r.expires_at === NEVER ? null : r.expires_at;
  }

  /** Ends every unused link of that kind for the account, and forgets their tokens. */
  private endInvites(userId: string, purpose: "pair" | "reset"): boolean {
    return (
      this.db
        .query("UPDATE invites SET used_at = ?, token = NULL WHERE user_id = ? AND purpose = ? AND used_at IS NULL")
        .run(now(), userId, purpose).changes > 0
    );
  }

  /** Cancels an account's pending invite. False when it had none. */
  cancelInvite(userId: string): boolean {
    if (this.user(userId)?.has_password) return false;
    return this.endInvites(userId, "pair");
  }

  /**
   * The invite an account that has not joined can still use, with its token, for an admin to show
   * again. Null when there is none, or only one from before tokens were kept.
   */
  pendingInvite(userId: string): { token: string; created_at: string; invited_by: string | null } | null {
    if (this.user(userId)?.has_password) return null;
    return (
      (this.db
        .query(
          "SELECT token, created_at, invited_by FROM invites WHERE user_id = ? AND purpose = 'pair' AND used_at IS NULL AND token IS NOT NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
        )
        .get(userId, now()) as any) ?? null
    );
  }

  /** The user an unused, unexpired link of that kind belongs to. */
  inviteUser(token: string, purpose: "pair" | "reset" = "pair"): User | null {
    return this.inviteInfo(token, purpose)?.user ?? null;
  }

  /** An unused, unexpired link's account and the name of the admin who made it, if one did. */
  inviteInfo(token: string, purpose: "pair" | "reset" = "pair"): { user: User; by: string | null } | null {
    const r = this.db
      .query("SELECT user_id, invited_by FROM invites WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?")
      .get(hashToken(token), purpose, now()) as any;
    if (!r) return null;
    const u = this.user(r.user_id);
    if (!u || u.disabled) return null;
    return { user: u, by: r.invited_by ? (this.user(r.invited_by)?.name ?? null) : null };
  }

  /**
   * Signs a device in with a pairing link. An invite stays usable until the person has joined; a
   * device link is spent. Returns the device token, or null.
   */
  redeemInvite(token: string, deviceName: string): { token: string; user: User; device: string } | null {
    return this.db.transaction(() => {
      const user = this.inviteUser(token, "pair");
      if (!user) return null;
      if (user.has_password) this.db.query("UPDATE invites SET used_at = ?, token = NULL WHERE token_hash = ?").run(now(), hashToken(token));
      return this.newDevice(user, deviceName);
    })();
  }

  /** When any of an account's devices, signed out ones too, was last used; null without devices. */
  lastSeen(userId: string): string | null {
    const r = this.db
      .query("SELECT MAX(COALESCE(last_seen_at, created_at)) AS at FROM devices WHERE user_id = ?")
      .get(userId) as any;
    return r?.at ?? null;
  }

  /** Spends a reset link: sets the new password and signs this device in. */
  async redeemReset(token: string, password: string, deviceName: string) {
    const user = this.inviteUser(token, "reset");
    if (!user) return null;
    await this.setPassword(user.id, password);
    this.db.query("UPDATE invites SET used_at = ? WHERE token_hash = ?").run(now(), hashToken(token));
    // Read again: the account has a password now, so setup is done.
    return this.newDevice(this.user(user.id)!, deviceName);
  }

  /** The user and device behind a device token. */
  auth(token: string): { user: User; device: Device } | null {
    const d = this.db
      .query("SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL")
      .get(hashToken(token)) as any;
    if (!d) return null;
    const user = this.user(d.user_id);
    if (!user || user.disabled) return null;
    if (!d.last_seen_at || Date.now() - Date.parse(d.last_seen_at) > 600_000) {
      this.db.query("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(now(), d.id);
    }
    const { token_hash: _t, accent: _a, ...device } = d;
    return { user, device };
  }

  devices(userId: string): Device[] {
    return this.db
      .query(
        "SELECT id, user_id, name, created_at, last_seen_at, revoked_at FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at",
      )
      .all(userId) as Device[];
  }

  /** Renames one of the account's own devices that is still signed in. */
  renameDevice(id: string, userId: string, name: string): boolean {
    return this.db.query("UPDATE devices SET name = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").run(name, id, userId).changes > 0;
  }

  revokeDevice(id: string, userId?: string): boolean {
    const q = userId
      ? this.db.query("UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL").run(now(), id, userId)
      : this.db.query("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now(), id);
    this.db.query("DELETE FROM push_subs WHERE device_id = ?").run(id);
    return q.changes > 0;
  }

  // ---- events ------------------------------------------------------------------------------

  /**
   * Validates and appends one event. Posting an event ID that already exists returns the first
   * result, so clients can retry.
   */
  append(ledgerId: string, ev: NewEvent, user: string, opts: { system?: boolean } = {}): { seq: number; duplicate: boolean } {
    if (typeof ev.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(ev.id)) throw new DomainError("invalid", "event id must be an ID");
    if (typeof ev.type !== "string") throw new DomainError("invalid", "type missing");
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(ledgerId)) throw new DomainError("invalid", "ledger id must be an ID");
    const existing = this.db.query("SELECT seq, ledger, user FROM events WHERE id = ?").get(ev.id) as any;
    if (existing) {
      if (existing.ledger !== ledgerId || existing.user !== user)
        throw new DomainError("exists", "event ID used elsewhere", 409);
      return { seq: existing.seq, duplicate: true };
    }
    const state = this.ledgers.get(ledgerId) ?? null;
    const data = validate(state, ledgerId, ev, user, this.ctx(), opts);
    const at = now();
    const r = this.db
      .query("INSERT INTO events (id, ledger, user, at, type, data) VALUES (?, ?, ?, ?, ?, ?)")
      .run(ev.id, ledgerId, user, at, ev.type, JSON.stringify(data));
    const stored: StoredEvent = { seq: Number(r.lastInsertRowid), id: ev.id, ledger: ledgerId, user, at, type: ev.type, data };
    const next = apply(state, stored);
    this.ledgers.set(ledgerId, next);
    for (const fn of this.listeners) {
      try {
        fn(ledgerId, stored);
      } catch (e) {
        console.error("listener failed", e);
      }
    }
    // The last agreement to delete the ledger, or the last holdout leaving, deletes it.
    if (next.deleteRequest && deleteAgreed(next, this.ctx())) {
      const rid = next.deleteRequest.id;
      this.append(ledgerId, { id: derivedId(`deleted:${ledgerId}:${rid}`), type: "ledger.deleted", data: {} }, "system", { system: true });
    }
    return { seq: stored.seq, duplicate: false };
  }

  /** Ledgers everyone agreed to delete, for the admin CLI. */
  deletedLedgers(): LedgerState[] {
    return [...this.ledgers.values()].filter((l) => l.deleted);
  }

  /** Brings a deleted ledger back for its members, with a new event. Admin CLI only. */
  restoreLedger(id: string): boolean {
    const l = this.ledgers.get(id);
    if (!l?.deleted) return false;
    this.append(id, { id: newId(), type: "ledger.restored", data: {} }, "system", { system: true });
    return true;
  }

  events(ledgerId: string): StoredEvent[] {
    return (this.db.query("SELECT * FROM events WHERE ledger = ? ORDER BY seq").all(ledgerId) as any[]).map((r) => this.row(r));
  }

  recentEvents(ledgerId: string, limit: number): StoredEvent[] {
    return (this.db.query("SELECT * FROM events WHERE ledger = ? ORDER BY seq DESC LIMIT ?").all(ledgerId, limit) as any[]).map(
      (r) => this.row(r),
    );
  }

  eventsSince(ledgers: string[], since: number, limit = 500): StoredEvent[] {
    if (!ledgers.length) return [];
    const marks = ledgers.map(() => "?").join(",");
    return (
      this.db
        .query(`SELECT * FROM events WHERE seq > ? AND ledger IN (${marks}) ORDER BY seq LIMIT ?`)
        .all(since, ...ledgers, limit) as any[]
    ).map((r) => this.row(r));
  }

  lastSeq(): number {
    return ((this.db.query("SELECT MAX(seq) AS s FROM events").get() as any)?.s as number) ?? 0;
  }

  ledgersOf(userId: string): LedgerState[] {
    return [...this.ledgers.values()].filter((l) => isActiveMember(l, userId));
  }

  // ---- photos ------------------------------------------------------------------------------

  photoPath(id: string): string {
    return join(this.dataDir, "photos", id + ".jpg");
  }

  photo(id: string): { id: string; ledger: string } | null {
    return (this.db.query("SELECT id, ledger FROM photos WHERE id = ?").get(id) as any) ?? null;
  }

  addPhoto(id: string, ledger: string, userId: string, size: number) {
    this.db.query("INSERT INTO photos (id, ledger, user_id, size, created_at) VALUES (?, ?, ?, ?, ?)").run(id, ledger, userId, size, now());
  }

  // ---- settings ----------------------------------------------------------------------------

  setting(key: string): string | null {
    return ((this.db.query("SELECT value FROM settings WHERE key = ?").get(key) as any)?.value as string) ?? null;
  }

  setSetting(key: string, value: string) {
    this.db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  // ---- backups -----------------------------------------------------------------------------

  /** Writes a consistent copy of the database to backups/ and keeps the newest `keep`. */
  backup(date: string, keep = 14): string {
    const dir = join(this.dataDir, "backups");
    const file = join(dir, `splititer-${date}.sqlite`);
    try {
      unlinkSync(file);
    } catch {}
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const old = readdirSync(dir)
      .filter((f) => /^splititer-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f))
      .sort()
      .reverse()
      .slice(keep);
    for (const f of old) unlinkSync(join(dir, f));
    return file;
  }
}
