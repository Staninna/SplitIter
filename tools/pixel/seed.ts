import { palette, roles, SEED } from "../../server/src/theme";

// The fixed data both sides show. Accounts come from the CLI (before the server starts), the rest
// through the API with fixed IDs, names, amounts and dates, so every run renders the same pixels.

export const GROUP = "pixel-ski-trip";
export const DIRECT = "pixel-direct";
/** A group with nothing in it yet, for the empty states. */
export const EMPTY = "pixel-book-club";
/** The entry the detail screen opens: the newest one, with a photo and two versions. */
export const PHOTO_ENTRY = "pixel-e-dinner";
/** The group's own category, for the screens that change or remove one. */
export const CATEGORY = "pixel-cat-gear";
/** Alex's request to Bea to pay back, and Chris's repayment that waits for Alex. */
export const PAY_REQUEST = "pixel-req-bea";
export const PAY_WAITING = "pixel-e-chris-paid";

const M = { alex: "m-alex", bea: "m-bea", chris: "m-chris", dana: "m-dana" };
const ALL = [M.alex, M.bea, M.chris, M.dana];
const PHOTO = "pixel-photo-receipt";

export interface Seeded {
  /** A new pairing link for Alex, the admin both sides sign in as. A new link ends the last one. */
  invite: () => Promise<string>;
  /** The same for Bea, the normal user. */
  inviteBea: () => Promise<string>;
  /** A new pairing link for Cleo, an account an admin made that has not finished setup. */
  inviteCleo: () => Promise<string>;
  /** The API devices the seed paired: Alex (admin) and Bea, with their account IDs. */
  alex: { token: string; id: string };
  bea: { token: string; id: string };
  /** Chris and Dana are in the group with them; each joined on one device. */
  chris: { token: string; id: string };
  dana: { token: string; id: string };
  /** Cleo has no device and no password yet. */
  cleo: { id: string };
  /** The group with Alex and Bea in it, when the seed made one. */
  group: string | null;
}

type Payers = [string, number][];
type Split = { mode: "equal" | "shares" | "exact"; parts: { member: string; value: number }[] };

const equal = (members = ALL): Split => ({ mode: "equal", parts: members.map((member) => ({ member, value: 1 })) });
const to = (member: string, amount: number): Split => ({ mode: "exact", parts: [{ member, value: amount }] });

function entry(kind: string, title: string, date: string, amount: number, payers: Payers, split: Split, category: string | null, extra: object = {}) {
  return {
    kind,
    title,
    date,
    currency: "EUR",
    amount,
    rate: null,
    payers: payers.map(([member, amount]) => ({ member, amount })),
    split,
    category,
    note: null,
    photo: null,
    ...extra,
  };
}

/** `bun src/cli.ts ...` in the server folder, on the fixed clock; returns the link it prints. */
function cli(serverDir: string, env: Record<string, string>, clock: string, args: string[]): string {
  const p = Bun.spawnSync(["bun", "--preload", clock, "src/cli.ts", ...args], { cwd: serverDir, env: { ...process.env, ...env } });
  const out = p.stdout.toString();
  if (p.exitCode !== 0) throw new Error(`cli ${args.join(" ")} failed: ${p.stderr.toString()}`);
  const link = out.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error(`cli ${args.join(" ")} printed no link: ${out}`);
  return link;
}

/**
 * Makes the five accounts. Run before the server starts, so only one process writes the database.
 * Cleo comes last and stays new: no email, no device, no password.
 */
export function createAccounts(serverDir: string, env: Record<string, string>, clock: string) {
  return {
    alex: cli(serverDir, env, clock, ["create-admin", "Alex", "--email", "alex@example.org"]),
    bea: cli(serverDir, env, clock, ["create-user", "Bea", "--email", "bea@example.org"]),
    chris: cli(serverDir, env, clock, ["create-user", "Chris", "--email", "chris@example.org"]),
    dana: cli(serverDir, env, clock, ["create-user", "Dana", "--email", "dana@example.org"]),
    cleo: cli(serverDir, env, clock, ["create-user", "Cleo"]),
  };
}

/** The password Alex and Bea chose when they finished setup. */
export const PASSWORD = "fixture-password";

/**
 * `group` adds an admin group with Alex and Bea in it, for the admin screens. `deleting` has Bea
 * ask to delete the one-on-one ledger, for the screens of an open request. `phoneColours` stores
 * phone colours for Alex and Bea and keeps the default theme in use, so the app's own upload on
 * start (which takes over only for an account with no colour yet) leaves every screen on the
 * default theme. `paying` adds a pay-back request and a repayment waiting to be confirmed.
 * `empty` adds a group of Alex and Chris with nothing in it yet.
 */
export async function seed(
  base: string,
  links: { alex: string; bea: string; chris: string; dana: string; cleo: string },
  locale: "en" | "nl",
  receipt: Uint8Array,
  opts: { group?: boolean; deleting?: boolean; phoneColours?: boolean; paying?: boolean; empty?: boolean } = {},
): Promise<Seeded> {
  const call = async (token: string | null, method: string, path: string, body?: unknown, type = "application/json") => {
    const headers: Record<string, string> = { "content-type": type };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : body instanceof Uint8Array ? new Blob([body as Uint8Array<ArrayBuffer>]) : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  const pair = async (link: string, device: string) =>
    (await call(null, "POST", "/api/pair", { token: link.split("/").pop(), device_name: device })) as { token: string; user: { id: string } };

  const alex = await pair(links.alex, "Laptop");
  const bea = await pair(links.bea, "Pixel 8a");
  const chris = await pair(links.chris, "Phone");
  const dana = await pair(links.dana, "Phone");
  // They keep the email the admin gave them and choose a password, as every new account must.
  // They have been around: the first-run tour is behind them. Cleo, new, still has it to come.
  for (const who of [alex, bea, chris, dana]) {
    await call(who.token, "POST", "/api/me/setup", { password: PASSWORD });
    await call(who.token, "PATCH", "/api/me", { tour_seen: true });
  }
  const cleo = ((await call(alex.token, "GET", "/api/admin/users")) as { id: string; name: string }[]).find((u) => u.name === "Cleo")!.id;
  await call(alex.token, "PATCH", "/api/me", { iban: "NL91ABNA0417164300", locale });
  await call(bea.token, "PATCH", "/api/me", { iban: "NL44RABO0123456789", locale });
  if (opts.phoneColours) {
    const roleMap = (dark: boolean) => Object.fromEntries(Object.keys(roles).map((k) => [k, palette(SEED, dark)[k]]));
    for (const who of [alex, bea]) {
      await call(who.token, "PUT", "/api/me/accent/system", { light: roleMap(false), dark: roleMap(true), select: false });
      await call(who.token, "PUT", "/api/me/accent", { accent: null });
    }
  }
  let group: string | null = null;
  if (opts.group) {
    group = ((await call(alex.token, "POST", "/api/admin/groups", { name: "Friends" })) as { id: string }).id;
    for (const user of [alex.user.id, bea.user.id]) await call(alex.token, "POST", `/api/admin/groups/${group}/users`, { user });
  }

  let n = 0;
  const post = (token: string, ledger: string, type: string, data: object) =>
    call(token, "POST", `/api/ledgers/${ledger}/events`, { id: `pixel-ev-${String(++n).padStart(3, "0")}`, type, data });

  // Made first, so it lists last on Alex's home and the rows above stay where they were. Its event
  // ID is its own, so the ones below keep their numbers.
  if (opts.empty) {
    await call(alex.token, "POST", `/api/ledgers/${EMPTY}/events`, {
      id: "pixel-ev-book-club",
      type: "ledger.created",
      data: {
        kind: "group",
        name: "Book club",
        currency: "EUR",
        members: [
          { id: "b-alex", name: "Alex", user: alex.user.id },
          { id: "b-chris", name: "Chris", user: chris.user.id },
        ],
      },
    });
  }

  // The group: four accounts. Chris and Dana use only their phones.
  await post(alex.token, GROUP, "ledger.created", {
    kind: "group",
    name: "Ski trip",
    currency: "EUR",
    members: [
      { id: M.alex, name: "Alex", user: alex.user.id },
      { id: M.bea, name: "Bea", user: bea.user.id },
      { id: M.chris, name: "Chris", user: chris.user.id },
      { id: M.dana, name: "Dana", user: dana.user.id },
    ],
  });
  await post(bea.token, GROUP, "category.added", { id: CATEGORY, name: "Ski gear", emoji: "🎿" });
  await call(alex.token, "PUT", `/api/photos/${PHOTO}?ledger=${GROUP}`, receipt, "image/jpeg");

  const e = (token: string, id: string, data: object) => post(token, GROUP, "entry.created", { id, ...data });
  await e(alex.token, "pixel-e-train", entry("expense", "Train to Zermatt", "2026-11-01", 23760, [[M.alex, 15000], [M.bea, 8760]], equal(), "transport"));
  await e(alex.token, "pixel-e-chalet", entry("expense", "Chalet", "2026-11-02", 96000, [[M.alex, 96000]], equal(), "stay"));
  await e(bea.token, "pixel-e-groceries", entry("expense", "Groceries", "2026-11-03", 8645, [[M.bea, 8645]], equal(), "groceries"));
  await e(alex.token, "pixel-e-passes", entry("expense", "Ski passes", "2026-11-04", 54000, [[M.alex, 54000]], { mode: "shares", parts: [{ member: M.alex, value: 2 }, { member: M.bea, value: 2 }, { member: M.chris, value: 1 }, { member: M.dana, value: 1 }] }, "activities"));
  await e(bea.token, "pixel-e-fondue", { ...entry("expense", "Fondue", "2026-11-05", 9600, [[M.bea, 9600]], equal(), "eating_out"), currency: "CHF", rate: "1.065" });
  await e(alex.token, "pixel-e-loan", entry("transfer", "", "2026-11-06", 5000, [[M.alex, 5000]], to(M.chris, 5000), null));
  await e(bea.token, "pixel-e-firewood", entry("expense", "Firewood", "2026-11-07", 2500, [[M.dana, 2500]], equal(), "household"));
  await e(bea.token, "pixel-e-souvenirs", entry("expense", "Souvenirs", "2026-11-08", 3600, [[M.bea, 3600]], { mode: "exact", parts: [{ member: M.alex, value: 1200 }, { member: M.bea, value: 2400 }] }, "gifts"));
  await e(alex.token, "pixel-e-parking", entry("expense", "Parking", "2026-11-09", 4000, [[M.alex, 4000]], equal(), "transport"));
  await e(alex.token, "pixel-e-deposit", entry("income", "Deposit back", "2026-11-10", 30000, [[M.alex, 30000]], equal(), "stay"));
  await e(bea.token, "pixel-e-power", entry("expense", "Electricity", "2026-11-11", 6000, [[M.bea, 6000]], equal(), "bills"));
  await e(alex.token, "pixel-e-payment", entry("payment", "", "2026-11-12", 10000, [[M.chris, 10000]], to(M.alex, 10000), null));
  const dinner = entry("expense", "Dinner at the hut", "2026-11-14", 12350, [[M.chris, 12350]], equal(), "eating_out", { photo: PHOTO });
  await e(alex.token, PHOTO_ENTRY, dinner);
  await post(bea.token, GROUP, "entry.revised", { id: PHOTO_ENTRY, ...dinner, amount: 13250, payers: [{ member: M.chris, amount: 13250 }], note: "Tip included" });
  // A monthly rule that asks first. Rules count from the day they are made, so an occurrence on
  // the fixed date (28 Nov) is the one that shows as due.
  await post(alex.token, GROUP, "rule.created", {
    id: "pixel-rule-cleaning",
    mode: "confirm",
    every: "month",
    interval: 1,
    start: "2026-10-28",
    end: null,
    template: entry("expense", "Cleaning", "2026-10-28", 8000, [[M.alex, 8000]], equal(), "household"),
  });

  // A settled one-on-one ledger.
  await post(alex.token, DIRECT, "ledger.created", {
    kind: "direct",
    name: "",
    currency: "EUR",
    members: [
      { id: "d-alex", name: "Alex", user: alex.user.id },
      { id: "d-bea", name: "Bea", user: bea.user.id },
    ],
  });
  const d = (token: string, id: string, data: object) => post(token, DIRECT, "entry.created", { id, ...data });
  await d(alex.token, "pixel-d-concert", entry("transfer", "Concert tickets", "2026-11-16", 4500, [["d-alex", 4500]], to("d-bea", 4500), null));
  await d(bea.token, "pixel-d-back", entry("payment", "", "2026-11-18", 4500, [["d-bea", 4500]], to("d-alex", 4500), null));
  // Bea recorded paying back, so it waits until Alex says he got it.
  await post(alex.token, DIRECT, "settlement.confirmed", { id: "pixel-d-back" });
  if (opts.deleting) await post(bea.token, DIRECT, "ledger.delete_requested", { id: "pixel-delete" });
  if (opts.paying) {
    // Alex asks Bea to pay back, with a Tikkie; Chris says he paid Alex, which waits for Alex.
    await post(alex.token, GROUP, "payment.requested", { id: PAY_REQUEST, from: M.bea, amount: 16766, link: "https://tikkie.me/pay/Tikkie/pixel" });
    await e(chris.token, PAY_WAITING, entry("payment", "", "2026-11-27", 10000, [[M.chris, 10000]], to(M.alex, 10000), null));
  }

  return {
    invite: async () => ((await call(alex.token, "POST", "/api/me/invite")) as { url: string }).url,
    inviteBea: async () => ((await call(bea.token, "POST", "/api/me/invite")) as { url: string }).url,
    inviteCleo: async () => ((await call(alex.token, "POST", `/api/admin/users/${cleo}/invite`)) as { invite_url: string }).invite_url,
    alex: { token: alex.token, id: alex.user.id },
    bea: { token: bea.token, id: bea.user.id },
    chris: { token: chris.token, id: chris.user.id },
    dana: { token: dana.token, id: dana.user.id },
    cleo: { id: cleo },
    group,
  };
}
