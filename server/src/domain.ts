// The ledger domain: event types, validation, replay, balances and settling.
// A ledger's state is the fold of its append-only event log. Nothing here touches the database.

import { allocate, convert, isCurrency } from "./money";
import { dateOf, type Every, isDate, isOccurrence, occurrencesBetween } from "./dates";

export const BUILTIN_CATEGORIES: { id: string; emoji: string }[] = [
  { id: "groceries", emoji: "🛒" },
  { id: "eating_out", emoji: "🍽️" },
  { id: "transport", emoji: "🚆" },
  { id: "stay", emoji: "🏨" },
  { id: "activities", emoji: "🎟️" },
  { id: "household", emoji: "🏠" },
  { id: "bills", emoji: "🧾" },
  { id: "gifts", emoji: "🎁" },
  { id: "other", emoji: "📦" },
];
const BUILTIN_IDS = new Set(BUILTIN_CATEGORIES.map((c) => c.id));

export type Kind = "expense" | "income" | "transfer" | "payment";
export const KINDS: Kind[] = ["expense", "income", "transfer", "payment"];
export type SplitMode = "equal" | "shares" | "exact";

export interface Entry {
  kind: Kind;
  title: string;
  date: string;
  currency: string;
  amount: number;
  rate: string | null;
  payers: { member: string; amount: number }[];
  split: { mode: SplitMode; parts: { member: string; value: number }[] };
  category: string | null;
  note: string | null;
  photo: string | null;
  rule: string | null;
  occurrence: string | null;
}

export type Template = Omit<Entry, "date" | "rule" | "occurrence">;

export interface StoredEvent {
  seq: number;
  id: string;
  ledger: string;
  user: string;
  at: string;
  type: string;
  data: any;
}

export interface Member {
  id: string;
  name: string;
  user: string | null;
  left: boolean;
}

export interface EntryVersion extends Entry {
  version: number;
  by: string;
  at: string;
}

export interface EntryState {
  id: string;
  versions: EntryVersion[];
  voided: boolean;
  /**
   * A repayment someone other than its receiver recorded: it waits for the receiver's "Received",
   * or 7 days, and counts in no balance until then. Payments from before 0.5 never wait.
   */
  waiting: boolean;
  /** When the current wait started, for the 7 days. */
  waitingSince: string | null;
  /** The pay-back request this repayment answers, set when it was recorded. */
  request: string | null;
  /** The receiver said "Not received": the repayment is undone (voided) and counts nowhere. */
  notReceived: { by: string; at: string; message: string | null } | null;
}

/**
 * A pay-back request: the member owed (`to`) asks `from` to pay back `amount`, with an optional
 * payment link. It keeps its amount when balances move. A repayment entry that names it answers
 * it; "Not received" on that repayment opens it again.
 */
export interface PayRequest {
  id: string;
  from: string;
  to: string;
  /** The account that asked. */
  by: string;
  amount: number;
  at: string;
  link: string | null;
  linkAt: string | null;
  cancelled: boolean;
  /** The one reminder after 3 days went out. */
  reminded: boolean;
  /** The last "Not received" on a repayment of it. */
  notReceived: { at: string; message: string | null } | null;
}

/** Days a request waits before its one reminder, and a repayment before it counts by itself. */
export const REMIND_DAYS = 3;
export const CONFIRM_DAYS = 7;

export interface Rule {
  id: string;
  mode: "auto" | "confirm";
  every: Every;
  interval: number;
  start: string;
  end: string | null;
  template: Template;
  stopped: boolean;
  by: string;
  createdOn: string;
  skipped: Set<string>;
  fired: Set<string>;
}

export interface Category {
  id: string;
  name: string;
  emoji: string;
  /** A removed category can't be picked any more; entries that have it keep showing it. */
  removed: boolean;
}

/**
 * An open request to delete the ledger. Every active member with an account must agree; the asker
 * agrees by asking. One "keep it", or the asker cancelling, ends it. No time limit.
 */
export interface DeleteRequest {
  id: string;
  /** The account that asked. */
  by: string;
  at: string;
  /** The accounts that agreed, the asker included. */
  agreed: Set<string>;
}

export interface LedgerState {
  id: string;
  kind: "group" | "direct";
  name: string;
  currency: string;
  archived: boolean;
  members: Member[];
  entries: Map<string, EntryState>;
  rules: Map<string, Rule>;
  categories: Category[];
  deleteRequest: DeleteRequest | null;
  /** Pay-back requests by ID, cancelled and answered ones included. */
  requests: Map<string, PayRequest>;
  /** Deleted by everyone's agreement: hidden from everyone, kept in the log, restorable from the CLI. */
  deleted: boolean;
  seq: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 422,
  ) {
    super(message);
  }
}

const fail = (code: string, message: string, status = 422): never => {
  throw new DomainError(code, message, status);
};

/** What validation needs from outside the ledger. */
export interface Context {
  userActive(id: string): boolean;
  /** Whether `actor` may pick account `target` as a new member: they share a group, or actor is an admin. */
  canPick(actor: string, target: string): boolean;
  photoInLedger(photo: string, ledger: string): boolean;
}

/** Adding an account the author can't pick is refused, whatever client sent it. */
const mayPick = (ctx: Context, actor: string, target: string) => {
  if (!ctx.canPick(actor, target)) fail("not_visible", "you can only add people who share a group with you; ask an admin", 403);
};

// ---------------------------------------------------------------------------------------------
// Validation helpers

const str = (v: unknown, field: string, min: number, max: number): string => {
  if (typeof v !== "string") fail("invalid", `${field} must be text`);
  const s = (v as string).trim();
  if (s.length < min || s.length > max) fail("invalid", `${field} must be ${min} to ${max} characters`);
  return s;
};

const id = (v: unknown, field: string): string => {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) fail("invalid", `${field} must be an ID`);
  return v as string;
};

const int = (v: unknown, field: string, min: number, max: number): number => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max)
    fail("invalid", `${field} must be a whole number from ${min} to ${max}`);
  return v as number;
};

const optStr = (v: unknown, field: string, max: number): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const s = str(v, field, 0, max);
  return s === "" ? null : s;
};

const MAX_AMOUNT = 100_000_000_000;

function member(state: LedgerState, mid: string): Member | undefined {
  return state.members.find((m) => m.id === mid);
}

export function memberOfUser(state: LedgerState, user: string): Member | undefined {
  return state.members.find((m) => m.user === user);
}

/** Whether `user` sees the ledger: a linked member who has not left, of a ledger not deleted. */
export function isActiveMember(state: LedgerState, user: string): boolean {
  if (state.deleted) return false;
  const m = memberOfUser(state, user);
  return !!m && !m.left;
}

/** The accounts that must agree to delete the ledger: members with an active account who have not left. */
export function deleteVoters(state: LedgerState, ctx: Pick<Context, "userActive">): string[] {
  return state.members.filter((m) => m.user && !m.left && ctx.userActive(m.user)).map((m) => m.user!);
}

/** Whether every account that must agree to the open request has agreed. */
export function deleteAgreed(state: LedgerState, ctx: Pick<Context, "userActive">): boolean {
  const r = state.deleteRequest;
  return !!r && deleteVoters(state, ctx).every((u) => r.agreed.has(u));
}

/** A category a new entry may pick: built in, or the ledger's own and not removed. */
function categoryExists(state: LedgerState, c: string): boolean {
  return BUILTIN_IDS.has(c) || state.categories.some((x) => x.id === c && !x.removed);
}

function customCategory(state: LedgerState, c: string): Category | undefined {
  return state.categories.find((x) => x.id === c);
}

// ---------------------------------------------------------------------------------------------
// Paying back: requests, and repayments that wait for their receiver

/** The account that receives a payment entry: its one split part's member's. Null for a guest. */
export function receiverOf(state: LedgerState, e: Entry): string | null {
  if (e.kind !== "payment") return null;
  return member(state, e.split.parts[0]?.member ?? "")?.user ?? null;
}

/**
 * Whether a payment recorded by `author` waits for its receiver: anyone but the receiver (or the
 * server) records it. A receiver without an account (an old guest) can't answer, so it counts.
 */
function waitsFor(state: LedgerState, e: Entry, author: string): boolean {
  const r = receiverOf(state, e);
  return e.kind === "payment" && author !== "system" && r !== null && r !== author;
}

/** What `from` pays `to` in the settle-up suggestion: what a request may ask for at most. */
export function owed(state: LedgerState, from: string, to: string): number {
  return settle(state)
    .filter((t) => t.from === from && t.to === to)
    .reduce((a, t) => a + t.amount, 0);
}

/** The repayment that answers a request and isn't deleted, if any. */
export function repaymentOf(state: LedgerState, requestId: string): EntryState | undefined {
  for (const e of state.entries.values()) if (e.request === requestId && !e.voided) return e;
  return undefined;
}

export type RequestStatus = "open" | "waiting" | "paid" | "cancelled";

/** Open until repaid; `waiting` while the repayment waits for the receiver; `paid` once it counts. */
export function requestStatus(state: LedgerState, r: PayRequest): RequestStatus {
  if (r.cancelled) return "cancelled";
  const p = repaymentOf(state, r.id);
  return p ? (p.waiting ? "waiting" : "paid") : "open";
}

/** A payment link: any https URL, used as is and never through a redirect. */
export function checkLink(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  let u: URL | null = null;
  try {
    u = new URL(s);
  } catch {}
  if (!u || u.protocol !== "https:" || !u.hostname || /\s/.test(s) || s.length > 1000)
    fail("invalid_link", "a payment link starts with https:// and is one web address");
  return s;
}

/** Payment sites people know, by host; any other https site gets a "check before paying" note. */
export const PAY_SITES: { key: string; name: string; hosts: string[] }[] = [
  { key: "tikkie", name: "Tikkie", hosts: ["tikkie.me"] },
  { key: "rabobank", name: "Rabobank", hosts: ["rabobank.nl", "rabobank.com"] },
  { key: "ing", name: "ING", hosts: ["ing.nl", "ing.com"] },
  { key: "abnamro", name: "ABN AMRO", hosts: ["abnamro.nl", "abnamro.com"] },
  { key: "bunq", name: "bunq.me", hosts: ["bunq.me"] },
  { key: "revolut", name: "Revolut", hosts: ["revolut.me", "revolut.com"] },
  { key: "ideal", name: "iDEAL", hosts: ["ideal.nl"] },
];

/** The known payment site a link goes to, by its host or a subdomain of it; null for any other. */
export function paySite(link: string | null): { key: string; name: string } | null {
  if (!link) return null;
  let host = "";
  try {
    host = new URL(link).hostname.toLowerCase();
  } catch {
    return null;
  }
  const s = PAY_SITES.find((x) => x.hosts.some((h) => host === h || host.endsWith("." + h)));
  return s ? { key: s.key, name: s.name } : null;
}

/**
 * Who hears about an event beyond the ledger's page: the accounts to notify, or null for every
 * member but the author. Pay-back requests and "Not received" concern the payer only; a receiver
 * confirming, by hand or after 7 days, tells nobody.
 */
export function audience(state: LedgerState, ev: StoredEvent): string[] | null {
  const d = ev.data ?? {};
  const userOf = (mid: string | undefined) => (mid ? (member(state, mid)?.user ?? null) : null);
  const only = (u: string | null) => (u ? [u] : []);
  switch (ev.type) {
    case "payment.requested":
    case "payment.link_set":
    case "payment.cancelled":
    case "payment.reminded":
      return only(userOf(state.requests.get(d.id)?.from));
    case "settlement.disputed": {
      const e = state.entries.get(d.id);
      return only(userOf(e ? current(e).payers[0]?.member : undefined));
    }
    case "settlement.confirmed":
      return [];
  }
  return null;
}

/**
 * Checks and normalises an entry. `allowed` are the members an entry may name: active members for
 * new entries; for revisions also the members the previous version named (they may have left).
 * `keepCategory` is a removed category the entry may still have: the one the previous version or
 * the rule's template had.
 */
function checkEntry(
  state: LedgerState,
  raw: any,
  ctx: Context,
  allowed: Set<string>,
  opts: { needDate: boolean; keepCategory?: string | null },
): Entry {
  if (!raw || typeof raw !== "object") fail("invalid", "entry missing");
  const kind = raw.kind as Kind;
  if (!KINDS.includes(kind)) fail("invalid", "kind must be expense, income, transfer or payment");
  const title = str(raw.title ?? "", "title", kind === "payment" || kind === "transfer" ? 0 : 1, 200);
  let date = raw.date;
  if (opts.needDate) {
    if (!isDate(date)) fail("invalid", "date must be YYYY-MM-DD");
  } else date = "";
  const currency = raw.currency;
  if (!isCurrency(currency)) fail("invalid", "currency must be an ISO 4217 code");
  const amount = int(raw.amount, "amount", 1, MAX_AMOUNT);
  let rate: string | null = null;
  if (currency !== state.currency) {
    if (typeof raw.rate !== "string" || !/^\d{1,12}(\.\d{1,12})?$/.test(raw.rate) || Number(raw.rate) <= 0)
      fail("invalid", "rate must be a positive decimal like 0.9213");
    rate = raw.rate;
    if (convert(amount, currency, state.currency, rate) <= 0) fail("invalid", "converted amount is zero");
  }

  const checkMember = (mid: unknown, field: string) => {
    const m = id(mid, field);
    if (!member(state, m)) fail("invalid", `${field}: no such member`);
    if (!allowed.has(m)) fail("invalid", `${field}: member has left this ledger`);
    return m;
  };

  if (!Array.isArray(raw.payers) || raw.payers.length === 0 || raw.payers.length > 100)
    fail("invalid", "payers must list at least one member");
  const payers = (raw.payers as any[]).map((p) => ({
    member: checkMember(p?.member, "payers"),
    amount: int(p?.amount, "payers amount", 1, MAX_AMOUNT),
  }));
  if (new Set(payers.map((p) => p.member)).size !== payers.length) fail("invalid", "a payer appears twice");
  if (payers.reduce((a, p) => a + p.amount, 0) !== amount) fail("invalid", "payer amounts must add up to the amount");

  const split = raw.split;
  if (!split || !["equal", "shares", "exact"].includes(split.mode)) fail("invalid", "split mode must be equal, shares or exact");
  if (!Array.isArray(split.parts) || split.parts.length === 0 || split.parts.length > 100)
    fail("invalid", "split must list at least one member");
  const mode = split.mode as SplitMode;
  const parts = (split.parts as any[]).map((p) => {
    const m = checkMember(p?.member, "split");
    if (mode === "equal") return { member: m, value: 1 };
    if (mode === "shares") return { member: m, value: int(p?.value, "share", 1, 1_000_000) };
    return { member: m, value: int(p?.value, "split amount", 0, MAX_AMOUNT) };
  });
  if (new Set(parts.map((p) => p.member)).size !== parts.length) fail("invalid", "a member appears twice in the split");
  if (mode === "exact") {
    if (parts.reduce((a, p) => a + p.value, 0) !== amount) fail("invalid", "split amounts must add up to the amount");
  }
  if (kind === "transfer" || kind === "payment") {
    if (payers.length !== 1) fail("invalid", "a transfer has one sender");
    if (parts.length !== 1 || mode !== "exact" || parts[0].value !== amount)
      fail("invalid", "a transfer has one receiver of the full amount");
    if (parts[0].member === payers[0].member) fail("invalid", "sender and receiver must differ");
  }

  let category: string | null = null;
  if (raw.category !== null && raw.category !== undefined && raw.category !== "") {
    category = id(raw.category, "category");
    if (!categoryExists(state, category) && category !== opts.keepCategory) fail("invalid", "no such category");
  }
  const note = optStr(raw.note, "note", 2000);
  let photo: string | null = null;
  if (raw.photo) {
    photo = id(raw.photo, "photo");
    if (!ctx.photoInLedger(photo, state.id)) fail("invalid", "photo not uploaded for this ledger");
  }
  return {
    kind,
    title,
    date,
    currency,
    amount,
    rate,
    payers,
    split: { mode, parts },
    category,
    note,
    photo,
    rule: null,
    occurrence: null,
  };
}

function checkSchedule(raw: any) {
  const mode = raw.mode;
  if (mode !== "auto" && mode !== "confirm") fail("invalid", "mode must be auto or confirm");
  const every = raw.every;
  if (!["week", "month", "year"].includes(every)) fail("invalid", "every must be week, month or year");
  const interval = int(raw.interval ?? 1, "interval", 1, 120);
  if (!isDate(raw.start)) fail("invalid", "start must be YYYY-MM-DD");
  const end = raw.end ?? null;
  if (end !== null && (!isDate(end) || end < raw.start)) fail("invalid", "end must be a date on or after start");
  return { mode, every, interval, start: raw.start as string, end: end as string | null };
}

function activeMembers(state: LedgerState): Set<string> {
  return new Set(state.members.filter((m) => !m.left).map((m) => m.id));
}

// ---------------------------------------------------------------------------------------------
// Validation of a whole event. Returns the normalised data to store.

export interface NewEvent {
  id: string;
  type: string;
  data: any;
}

export function validate(
  state: LedgerState | null,
  ledgerId: string,
  ev: NewEvent,
  user: string,
  ctx: Context,
  opts: { system?: boolean } = {},
): any {
  const d = ev.data ?? {};
  if (typeof d !== "object" || Array.isArray(d)) fail("invalid", "data must be an object");

  if (ev.type === "ledger.created") {
    if (state) fail("exists", "ledger already exists", 409);
    const kind = d.kind;
    if (kind !== "group" && kind !== "direct") fail("invalid", "kind must be group or direct");
    const name = kind === "group" ? str(d.name, "name", 1, 100) : "";
    if (!isCurrency(d.currency)) fail("invalid", "currency must be an ISO 4217 code");
    if (!Array.isArray(d.members)) fail("invalid", "members missing");
    // Guests (members without an account) are gone; old ones still replay.
    const members = (d.members as any[]).map((m) => {
      const u = m?.user ?? null;
      if (u === null) fail("invalid", "every member needs an account");
      if (typeof u !== "string" || !ctx.userActive(u)) fail("invalid", "unknown user");
      return { id: id(m?.id, "member id"), name: str(m?.name, "member name", 1, 60), user: u as string };
    });
    if (members.length < 1 || members.length > 100) fail("invalid", "a ledger needs members");
    if (kind === "direct" && members.length !== 2) fail("invalid", "a direct ledger has exactly two members");
    if (new Set(members.map((m) => m.id)).size !== members.length) fail("invalid", "member IDs must differ");
    const users = members.filter((m) => m.user).map((m) => m.user);
    if (new Set(users).size !== users.length) fail("invalid", "a user appears twice");
    if (!users.includes(user)) fail("invalid", "you must be a member of a ledger you create");
    for (const u of users) mayPick(ctx, user, u!);
    return { kind, name, currency: d.currency, members };
  }

  if (!state) fail("not_found", "no such ledger", 404);
  const s = state as LedgerState;
  if (s.deleted && ev.type !== "ledger.restored") fail("not_found", "no such ledger", 404);
  if (!opts.system && !isActiveMember(s, user)) fail("forbidden", "you are not a member of this ledger", 403);
  const req = s.deleteRequest;
  const requestId = () => {
    const rid = id(d.id, "request id");
    if (!req || req.id !== rid) fail("not_found", "this request to delete the ledger is over", 404);
    return rid;
  };

  // Deleting works on an archived ledger too.
  switch (ev.type) {
    case "ledger.delete_requested":
      if (req) fail("exists", "someone asked to delete this ledger already", 409);
      return { id: id(d.id, "request id") };
    case "ledger.delete_confirmed": {
      const rid = requestId();
      if (req!.agreed.has(user)) fail("invalid", "you agreed already");
      return { id: rid };
    }
    case "ledger.delete_declined": {
      const rid = requestId();
      if (req!.by === user) fail("invalid", "you asked; cancel the request instead");
      return { id: rid };
    }
    case "ledger.delete_cancelled": {
      const rid = requestId();
      if (req!.by !== user) fail("forbidden", "only the person who asked can cancel", 403);
      return { id: rid };
    }
    case "ledger.deleted":
      // The server appends it once everyone agreed.
      if (!opts.system) fail("invalid", "ask everyone to agree instead");
      if (!deleteAgreed(s, ctx)) fail("invalid", "not everyone agreed");
      return { request: req!.id };
    case "ledger.restored":
      // From the admin CLI only.
      if (!opts.system) fail("invalid", "unknown event type ledger.restored");
      if (!s.deleted) fail("invalid", "ledger is not deleted");
      return {};
  }

  // A repayment counts by itself after 7 days, also once the ledger is archived.
  const autoConfirm = opts.system && ev.type === "settlement.confirmed";
  if (s.archived && ev.type !== "ledger.unarchived" && !autoConfirm) fail("archived", "this ledger is archived");
  const isGroup = s.kind === "group";
  const request = (v: unknown) => s.requests.get(id(v, "request id")) ?? fail("not_found", "no such request", 404);

  switch (ev.type) {
    case "ledger.updated":
      if (!isGroup) fail("invalid", "direct ledgers have no name");
      return { name: str(d.name, "name", 1, 100) };
    case "ledger.archived":
      return {};
    case "ledger.unarchived":
      if (!s.archived) fail("invalid", "ledger is not archived");
      return {};
    case "member.added": {
      if (!isGroup) fail("invalid", "direct ledgers have two fixed members");
      const mid = id(d.id, "member id");
      if (member(s, mid)) fail("exists", "member ID taken", 409);
      const u = d.user ?? null;
      if (u === null) fail("invalid", "every member needs an account");
      if (typeof u !== "string" || !ctx.userActive(u)) fail("invalid", "unknown user");
      if (memberOfUser(s, u)) fail("exists", "that user is already a member");
      mayPick(ctx, user, u);
      if (s.members.length >= 100) fail("invalid", "a ledger has at most 100 members");
      return { id: mid, name: str(d.name, "name", 1, 60), user: u };
    }
    // Guests are gone: nothing renames or links one any more. Old events of both still replay.
    case "member.renamed":
    case "member.linked":
      return fail("invalid", "guests are no longer supported");
    case "member.left": {
      if (!isGroup) fail("invalid", "you can't leave a direct ledger; archive it");
      const m = member(s, id(d.id, "member id")) ?? fail("not_found", "no such member", 404);
      if (m.left) fail("invalid", "member already left");
      if (balances(s).get(m.id) !== 0) fail("balance", "settle the balance to zero before leaving");
      return { id: m.id };
    }
    case "member.rejoined": {
      const m = member(s, id(d.id, "member id")) ?? fail("not_found", "no such member", 404);
      if (!m.left) fail("invalid", "member has not left");
      return { id: m.id };
    }
    case "category.added": {
      const cid = id(d.id, "category id");
      if (categoryExists(s, cid)) fail("exists", "category exists", 409);
      if (s.categories.length >= 100) fail("invalid", "at most 100 custom categories");
      return { id: cid, name: str(d.name, "name", 1, 40), emoji: str(d.emoji || "🏷️", "emoji", 1, 16) };
    }
    // The ledger's own categories change name and emoji or go; built-in ones stay as they are.
    case "category.updated": {
      const c = customCategory(s, id(d.id, "category id"));
      if (!c || c.removed) fail("not_found", "no such category", 404);
      return { id: c!.id, name: str(d.name, "name", 1, 40), emoji: str(d.emoji || "🏷️", "emoji", 1, 16) };
    }
    case "category.removed": {
      const c = customCategory(s, id(d.id, "category id"));
      if (!c || c.removed) fail("not_found", "no such category", 404);
      return { id: c!.id };
    }
    case "entry.created": {
      const eid = id(d.id, "entry id");
      if (s.entries.has(eid)) fail("exists", "entry ID taken", 409);
      const rule = d.rule ? (s.rules.get(id(d.rule, "rule")) ?? fail("not_found", "no such rule", 404)) : null;
      const entry = checkEntry(s, d, ctx, activeMembers(s), { needDate: true, keepCategory: rule?.template.category });
      if (rule) {
        const r = rule;
        if (!isDate(d.occurrence) || !isOccurrence(r.start, r.every, r.interval, d.occurrence))
          fail("invalid", "occurrence is not a date of this rule");
        if (r.fired.has(d.occurrence)) fail("exists", "this occurrence is already added", 409);
        entry.rule = r.id;
        entry.occurrence = d.occurrence;
      }
      const out: any = { id: eid, ...entry };
      // Paying back what someone asked for: the whole amount, from them to the asker.
      if (d.request !== undefined && d.request !== null && d.request !== "") {
        const r = request(d.request);
        const st = requestStatus(s, r);
        if (st === "cancelled") fail("invalid", "this request was cancelled");
        if (st !== "open") fail("exists", "this request is paid already", 409);
        if (entry.kind !== "payment" || entry.payers[0].member !== r.from || entry.split.parts[0].member !== r.to || entry.amount !== r.amount || entry.currency !== s.currency)
          fail("invalid", "paying back a request pays its whole amount, from the person asked to the person who asked");
        out.request = r.id;
      }
      // Stored with every new payment: replaying a payment from before this, without it, counts at once.
      if (entry.kind === "payment") out.waiting = waitsFor(s, entry, user);
      return out;
    }
    case "entry.revised": {
      const e = s.entries.get(id(d.id, "entry id")) ?? fail("not_found", "no such entry", 404);
      if (e.voided) fail("invalid", "restore the entry before editing it");
      const prev = e.versions[e.versions.length - 1];
      const allowed = activeMembers(s);
      for (const p of prev.payers) allowed.add(p.member);
      for (const p of prev.split.parts) allowed.add(p.member);
      const entry = checkEntry(s, d, ctx, allowed, { needDate: true, keepCategory: prev.category });
      entry.rule = prev.rule;
      entry.occurrence = prev.occurrence;
      const out: any = { id: e.id, ...entry };
      const people = (x: Entry) => [x.kind, x.payers[0]?.member, x.split.parts[0]?.member, x.amount, x.currency, x.rate].join("|");
      if (e.request && (entry.kind !== "payment" || people(entry) !== people(prev)))
        fail("invalid", "a repayment of a request keeps its people and amount; delete it and pay again instead");
      // Changing the money of a payment, or making one, waits for the receiver again; the receiver's
      // own change counts at once. A new title or note leaves it as it was.
      if (entry.kind === "payment") out.waiting = waitsFor(s, entry, user) && (e.waiting || people(entry) !== people(prev));
      return out;
    }
    case "entry.voided": {
      const e = s.entries.get(id(d.id, "entry id")) ?? fail("not_found", "no such entry", 404);
      if (e.voided) fail("invalid", "entry already deleted");
      return { id: e.id };
    }
    case "entry.restored": {
      const e = s.entries.get(id(d.id, "entry id")) ?? fail("not_found", "no such entry", 404);
      if (!e.voided) fail("invalid", "entry is not deleted");
      if (e.notReceived) fail("invalid", "this repayment was not received; record a new one instead");
      if (e.request) {
        const r = s.requests.get(e.request)!;
        if (r.cancelled || repaymentOf(s, r.id)) fail("invalid", "that request was cancelled or paid another way");
      }
      return { id: e.id };
    }
    // The receiver answers a repayment that waits: "Received" counts it, "Not received" undoes it.
    // The server confirms one by itself after 7 days.
    case "settlement.confirmed":
    case "settlement.disputed": {
      const e = s.entries.get(id(d.id, "entry id")) ?? fail("not_found", "no such repayment", 404);
      if (e.voided || !e.waiting) fail("invalid", "this repayment isn't waiting for an answer");
      if (!autoConfirm && receiverOf(s, current(e)) !== user) fail("forbidden", "only the person who got the money can answer", 403);
      if (ev.type === "settlement.confirmed") return { id: e.id };
      return { id: e.id, message: optStr(d.message, "message", 500) };
    }
    case "payment.requested": {
      const rid = id(d.id, "request id");
      if (s.requests.has(rid)) fail("exists", "request ID taken", 409);
      const me = memberOfUser(s, user)!;
      const from = member(s, id(d.from, "from")) ?? fail("not_found", "no such member", 404);
      if (from.left || from.id === me.id || !from.user) fail("invalid", "ask someone else in this ledger");
      const most = owed(s, from.id, me.id);
      if (most <= 0) fail("nothing_owed", "they owe you nothing here now");
      const amount = int(d.amount, "amount", 1, MAX_AMOUNT);
      if (amount > most) fail("too_much", "ask for at most what they owe you now");
      return { id: rid, from: from.id, to: me.id, amount, link: d.link ? checkLink(d.link) : null };
    }
    case "payment.link_set":
    case "payment.cancelled": {
      const r = request(d.id);
      if (r.by !== user) fail("forbidden", "only the person who asked can change the request", 403);
      const st = requestStatus(s, r);
      if (st === "cancelled" || st === "paid") fail("invalid", "this request is over");
      if (ev.type === "payment.cancelled") return { id: r.id };
      if (st !== "open") fail("invalid", "this request is paid and waits for your answer");
      return { id: r.id, link: checkLink(d.link) };
    }
    case "payment.reminded": {
      // The one reminder after 3 days, from the server.
      if (!opts.system) fail("invalid", "unknown event type payment.reminded");
      const r = request(d.id);
      if (r.reminded || requestStatus(s, r) !== "open") fail("invalid", "nothing to remind");
      return { id: r.id };
    }
    case "rule.created":
    case "rule.updated": {
      const rid = id(d.id, "rule id");
      const existing = s.rules.get(rid);
      if (ev.type === "rule.created" && existing) fail("exists", "rule ID taken", 409);
      if (ev.type === "rule.updated") {
        if (!existing) fail("not_found", "no such rule", 404);
        if (existing!.stopped) fail("invalid", "rule is stopped");
      }
      const sched = checkSchedule(d);
      const t = checkEntry(s, { ...d.template, date: sched.start }, ctx, activeMembers(s), {
        needDate: true,
        keepCategory: existing?.template.category,
      });
      const { date: _d, rule: _r, occurrence: _o, ...template } = t;
      return { id: rid, ...sched, template };
    }
    case "rule.stopped": {
      const r = s.rules.get(id(d.id, "rule id")) ?? fail("not_found", "no such rule", 404);
      if (r.stopped) fail("invalid", "rule already stopped");
      return { id: r.id };
    }
    case "rule.skipped": {
      const r = s.rules.get(id(d.id, "rule id")) ?? fail("not_found", "no such rule", 404);
      if (!isDate(d.occurrence) || !isOccurrence(r.start, r.every, r.interval, d.occurrence))
        fail("invalid", "occurrence is not a date of this rule");
      if (r.fired.has(d.occurrence) || r.skipped.has(d.occurrence)) fail("invalid", "occurrence already handled");
      return { id: r.id, occurrence: d.occurrence };
    }
  }
  return fail("invalid", `unknown event type ${ev.type}`);
}

// ---------------------------------------------------------------------------------------------
// Replay

export function apply(state: LedgerState | null, ev: StoredEvent): LedgerState {
  const d = ev.data;
  if (ev.type === "ledger.created") {
    return {
      id: ev.ledger,
      kind: d.kind,
      name: d.name,
      currency: d.currency,
      archived: false,
      members: d.members.map((m: any) => ({ id: m.id, name: m.name, user: m.user, left: false })),
      entries: new Map(),
      rules: new Map(),
      categories: [],
      deleteRequest: null,
      requests: new Map(),
      deleted: false,
      seq: ev.seq,
      createdBy: ev.user,
      createdAt: ev.at,
      updatedAt: ev.at,
    };
  }
  const s = state!;
  s.seq = ev.seq;
  s.updatedAt = ev.at;
  const m = () => s.members.find((x) => x.id === d.id)!;
  switch (ev.type) {
    case "ledger.updated":
      s.name = d.name;
      break;
    case "ledger.archived":
      s.archived = true;
      break;
    case "ledger.unarchived":
      s.archived = false;
      break;
    case "member.added":
      s.members.push({ id: d.id, name: d.name, user: d.user, left: false });
      break;
    case "member.renamed":
      m().name = d.name;
      break;
    case "member.linked":
      m().user = d.user;
      break;
    case "member.left":
      m().left = true;
      break;
    case "member.rejoined":
      m().left = false;
      break;
    case "category.added":
      s.categories.push({ id: d.id, name: d.name, emoji: d.emoji, removed: false });
      break;
    case "category.updated": {
      const c = s.categories.find((x) => x.id === d.id)!;
      c.name = d.name;
      c.emoji = d.emoji;
      break;
    }
    case "category.removed":
      s.categories.find((x) => x.id === d.id)!.removed = true;
      break;
    case "ledger.delete_requested":
      s.deleteRequest = { id: d.id, by: ev.user, at: ev.at, agreed: new Set([ev.user]) };
      break;
    case "ledger.delete_confirmed":
      s.deleteRequest?.agreed.add(ev.user);
      break;
    case "ledger.delete_declined":
    case "ledger.delete_cancelled":
      s.deleteRequest = null;
      break;
    case "ledger.deleted":
      s.deleted = true;
      s.deleteRequest = null;
      break;
    case "ledger.restored":
      s.deleted = false;
      break;
    case "entry.created": {
      // `waiting` and `request` belong to the repayment, not to its versions.
      const { id: eid, request, waiting, ...entry } = d;
      const w = waiting === true;
      s.entries.set(eid, {
        id: eid,
        versions: [{ ...entry, version: 1, by: ev.user, at: ev.at }],
        voided: false,
        waiting: w,
        waitingSince: w ? ev.at : null,
        request: request ?? null,
        notReceived: null,
      });
      if (entry.rule) s.rules.get(entry.rule)?.fired.add(entry.occurrence);
      // A new repayment of the request: the last "Not received" is history.
      if (request) s.requests.get(request)!.notReceived = null;
      break;
    }
    case "entry.revised": {
      const { id: eid, request: _r, waiting, ...entry } = d;
      const e = s.entries.get(eid)!;
      e.versions.push({ ...entry, version: e.versions.length + 1, by: ev.user, at: ev.at });
      const w = waiting === true;
      e.waitingSince = w ? (e.waiting ? e.waitingSince : ev.at) : null;
      e.waiting = w;
      break;
    }
    case "settlement.confirmed": {
      const e = s.entries.get(d.id)!;
      e.waiting = false;
      e.waitingSince = null;
      break;
    }
    case "settlement.disputed": {
      const e = s.entries.get(d.id)!;
      const note = { at: ev.at, message: d.message ?? null };
      e.voided = true;
      e.waiting = false;
      e.waitingSince = null;
      e.notReceived = { by: ev.user, ...note };
      if (e.request) s.requests.get(e.request)!.notReceived = note;
      break;
    }
    case "payment.requested":
      s.requests.set(d.id, {
        id: d.id,
        from: d.from,
        to: d.to,
        by: ev.user,
        amount: d.amount,
        at: ev.at,
        link: d.link ?? null,
        linkAt: d.link ? ev.at : null,
        cancelled: false,
        reminded: false,
        notReceived: null,
      });
      break;
    case "payment.link_set": {
      const r = s.requests.get(d.id)!;
      r.link = d.link;
      r.linkAt = ev.at;
      break;
    }
    case "payment.cancelled":
      s.requests.get(d.id)!.cancelled = true;
      break;
    case "payment.reminded":
      s.requests.get(d.id)!.reminded = true;
      break;
    case "entry.voided":
      s.entries.get(d.id)!.voided = true;
      break;
    case "entry.restored":
      s.entries.get(d.id)!.voided = false;
      break;
    case "rule.created":
      s.rules.set(d.id, {
        id: d.id,
        mode: d.mode,
        every: d.every,
        interval: d.interval,
        start: d.start,
        end: d.end,
        template: d.template,
        stopped: false,
        by: ev.user,
        createdOn: dateOf(ev.at),
        skipped: new Set(),
        fired: new Set(),
      });
      break;
    case "rule.updated": {
      const r = s.rules.get(d.id)!;
      Object.assign(r, { mode: d.mode, every: d.every, interval: d.interval, start: d.start, end: d.end, template: d.template });
      break;
    }
    case "rule.stopped":
      s.rules.get(d.id)!.stopped = true;
      break;
    case "rule.skipped":
      s.rules.get(d.id)!.skipped.add(d.occurrence);
      break;
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Money math

export function current(e: EntryState): EntryVersion {
  return e.versions[e.versions.length - 1];
}

/** The entry's total in ledger currency. */
export function converted(state: LedgerState, e: Entry): number {
  return convert(e.amount, e.currency, state.currency, e.rate);
}

/** Who paid and who owes how much of the entry, in ledger minor units, allocated in member order. */
export function allocations(state: LedgerState, e: Entry): { paid: Map<string, number>; owed: Map<string, number> } {
  const order = new Map(state.members.map((m, i) => [m.id, i]));
  const byOrder = <T extends { member: string }>(xs: T[]) =>
    [...xs].sort((a, b) => (order.get(a.member) ?? 0) - (order.get(b.member) ?? 0));
  const total = converted(state, e);
  const payers = byOrder(e.payers);
  const parts = byOrder(e.split.parts);
  const paid = allocate(total, payers.map((p) => p.amount));
  const owed = allocate(total, parts.map((p) => p.value));
  return {
    paid: new Map(payers.map((p, i) => [p.member, paid[i]])),
    owed: new Map(parts.map((p, i) => [p.member, owed[i]])),
  };
}

/** Net effect per member in ledger minor units: positive means the ledger owes them more. */
export function effects(state: LedgerState, e: Entry): Map<string, number> {
  const { paid, owed } = allocations(state, e);
  const sign = e.kind === "income" ? -1 : 1;
  const out = new Map<string, number>();
  const add = (mid: string, v: number) => out.set(mid, (out.get(mid) ?? 0) + v);
  for (const [m, v] of paid) add(m, sign * v);
  for (const [m, v] of owed) add(m, -sign * v);
  return out;
}

/** Balances count every entry that isn't deleted, except repayments still waiting for their receiver. */
export function balances(state: LedgerState): Map<string, number> {
  const out = new Map<string, number>(state.members.map((m) => [m.id, 0]));
  for (const e of state.entries.values()) {
    if (e.voided || e.waiting) continue;
    for (const [mid, v] of effects(state, current(e))) out.set(mid, (out.get(mid) ?? 0) + v);
  }
  return out;
}

export interface Transfer {
  from: string;
  to: string;
  amount: number;
}

/** Fewest-payments suggestion: the largest debtor pays the largest creditor, repeatedly. */
export function settle(state: LedgerState): Transfer[] {
  const order = new Map(state.members.map((m, i) => [m.id, i]));
  const bal = balances(state);
  const creditors = [...bal].filter(([, v]) => v > 0).map(([m, v]) => ({ m, v }));
  const debtors = [...bal].filter(([, v]) => v < 0).map(([m, v]) => ({ m, v: -v }));
  const sort = (xs: { m: string; v: number }[]) =>
    xs.sort((a, b) => b.v - a.v || order.get(a.m)! - order.get(b.m)!);
  const out: Transfer[] = [];
  while (true) {
    sort(creditors);
    sort(debtors);
    const c = creditors[0];
    const d = debtors[0];
    if (!c || !d || c.v === 0 || d.v === 0) break;
    const amount = Math.min(c.v, d.v);
    out.push({ from: d.m, to: c.m, amount });
    c.v -= amount;
    d.v -= amount;
    if (c.v === 0) creditors.shift();
    if (d.v === 0) debtors.shift();
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Recurring rules

/** Occurrences that are due and not yet added or skipped, never before the rule was made. */
export function dueOccurrences(r: Rule, todayDate: string): string[] {
  if (r.stopped) return [];
  const from = r.createdOn > r.start ? r.createdOn : r.start;
  return occurrencesBetween(r.start, r.every, r.interval, r.end, from, todayDate).filter(
    (o) => !r.fired.has(o) && !r.skipped.has(o),
  );
}

export function nextOccurrence(r: Rule, todayDate: string): string | null {
  if (r.stopped) return null;
  const tomorrow = new Date(todayDate + "T12:00:00Z");
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const t = tomorrow.toISOString().slice(0, 10);
  const from = r.createdOn > t ? r.createdOn : t;
  return occurrencesBetween(r.start, r.every, r.interval, r.end, from, "9999-12-31", 1)[0] ?? null;
}

export function displayName(state: LedgerState, forUser: string): string {
  if (state.kind === "group") return state.name;
  return state.members.find((m) => m.user !== forUser)?.name ?? "?";
}

export function categoryOf(state: LedgerState, c: string | null) {
  if (!c) return null;
  const b = BUILTIN_CATEGORIES.find((x) => x.id === c);
  if (b) return { id: b.id, name: null as string | null, emoji: b.emoji, builtin: true, removed: false };
  const x = state.categories.find((y) => y.id === c);
  return x ? { id: x.id, name: x.name as string | null, emoji: x.emoji, builtin: false, removed: x.removed } : null;
}
