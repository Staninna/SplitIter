import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app";
import { wireLive } from "../src/http";
import { runAutoRules } from "../src/jobs";
import { Store } from "../src/store";
import { palette, roles, SEED } from "../src/theme";

/** A full role map in one colour, the shape a phone uploads for system colours. */
const wallpaper = (hex: string) => Object.fromEntries(Object.keys(roles).map((k) => [k, hex]));

const dir = mkdtempSync(join(tmpdir(), "splititer-test-"));
const store = new Store(dir);
wireLive(store);
const app = buildApp(store, { dataDir: dir, publicUrl: "https://split.test", port: 0, androidCertSha256: ["AA:BB"], vapidPublic: "k" });

const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await app.fetch(
    new Request("https://split.test" + path, {
      method,
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...(body !== undefined && !(body instanceof Uint8Array) ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: (body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body)) as BodyInit | undefined,
    }),
  );
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, res };
};

let anna = "";
let bob = "";
let annaId = "";
let bobId = "";

/** Pairs a new account that has a password already, so it skips setup. */
async function pair(name: string, admin = false) {
  const u = store.createUser(name, admin);
  await store.setPassword(u.id, "test-password");
  const invite = store.createInvite(u.id);
  const r = await call("POST", "/api/pair", undefined, { token: invite, device_name: "test" });
  expect(r.status).toBe(200);
  // The link works once.
  const again = await call("POST", "/api/pair", undefined, { token: invite });
  expect(again.status).toBe(400);
  return { token: r.json.token as string, id: u.id };
}

/** An account without a device, as members once were guests. */
let cleoId = "";

beforeAll(async () => {
  ({ token: anna, id: annaId } = await pair("Anna", true));
  ({ token: bob, id: bobId } = await pair("Bob"));
  cleoId = store.createUser("Cleo", false).id;
});

describe("api", () => {
  test("needs a token", async () => {
    expect((await call("GET", "/api/me")).status).toBe(401);
    expect((await call("GET", "/api/me", anna)).json.name).toBe("Anna");
  });

  test("a group from creation to settled", async () => {
    const L = "ledger-1";
    const created = await call("POST", `/api/ledgers/${L}/events`, anna, {
      id: "ev-1",
      type: "ledger.created",
      data: {
        kind: "group",
        name: "Ski",
        currency: "EUR",
        members: [
          { id: "ma", name: "Anna", user: annaId },
          { id: "mb", name: "Bob", user: bobId },
          { id: "mc", name: "Cleo", user: cleoId },
        ],
      },
    });
    expect(created.status).toBe(201);

    const entry = {
      id: "ev-2",
      type: "entry.created",
      data: {
        id: "en-1",
        kind: "expense",
        title: "Fondue",
        date: "2026-11-20",
        currency: "EUR",
        amount: 9000,
        rate: null,
        payers: [{ member: "ma", amount: 9000 }],
        split: { mode: "shares", parts: [{ member: "ma", value: 1 }, { member: "mb", value: 1 }, { member: "mc", value: 1 }] },
        category: "eating_out",
        note: null,
        photo: null,
      },
    };
    expect((await call("POST", `/api/ledgers/${L}/events`, anna, entry)).status).toBe(201);
    // Retrying the same event is harmless.
    const dup = await call("POST", `/api/ledgers/${L}/events`, anna, entry);
    expect(dup.status).toBe(200);
    expect(dup.json.duplicate).toBe(true);

    const state = (await call("GET", `/api/ledgers/${L}`, bob)).json;
    expect(state.me).toBe("mb");
    expect(state.members.find((m: any) => m.id === "ma").balance).toBe(6000);
    expect(state.settle).toEqual([
      { from: "mb", to: "ma", amount: 3000, requested: 0 },
      { from: "mc", to: "ma", amount: 3000, requested: 0 },
    ]);
    expect(state.requests).toEqual([]);
    expect(state.entries[0].title).toBe("Fondue");
    expect(state.activity.length).toBe(2);

    const list = (await call("GET", "/api/ledgers", bob)).json;
    expect(list[0]).toMatchObject({ id: L, balance: -3000, name: "Ski" });

    const ppl = (await call("GET", "/api/people", bob)).json;
    expect(ppl).toEqual([{ key: "u:" + annaId, name: "Anna", user: annaId, totals: [{ currency: "EUR", amount: -3000 }] }]);

    const changes = (await call("GET", "/api/changes?since=0", bob)).json;
    expect(changes.items.length).toBe(2);
    expect(changes.items[1]).toMatchObject({ title: "Fondue", amount: 9000, author: "Anna" });
    expect((await call("GET", `/api/changes?since=${changes.seq}`, bob)).json.items).toEqual([]);

    const stats = (await call("GET", `/api/ledgers/${L}/stats`, bob)).json;
    expect(stats.total).toBe(9000);
    expect(stats.by_member.find((m: any) => m.member === "ma")).toMatchObject({ paid: 9000, share: 3000 });

    const csv = await call("GET", `/api/ledgers/${L}/export.csv`, bob);
    expect(csv.text).toContain("Fondue");

    // A bad event is refused with a reason.
    const bad = await call("POST", `/api/ledgers/${L}/events`, bob, { id: "ev-x", type: "member.left", data: { id: "mb" } });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toBe("balance");

    // Outsiders see nothing.
    const { token: eve } = await pair("Eve");
    expect((await call("GET", `/api/ledgers/${L}`, eve)).status).toBe(404);
    expect((await call("POST", `/api/ledgers/${L}/events`, eve, { ...entry, id: "ev-e" })).status).toBe(403);
  });

  test("people totals add up what is open with everyone, per currency", async () => {
    const { token: mia, id: miaId } = await pair("Mia");
    const { token: noah, id: noahId } = await pair("Noah");
    const g = store.createGroup("Totals");
    store.addToGroup(g.id, miaId);
    store.addToGroup(g.id, noahId);
    const pimId = store.createUser("Pim", false).id;
    store.addToGroup(g.id, pimId);
    expect((await call("GET", "/api/people/totals", mia)).json).toEqual([]);

    let n = 0;
    const post = async (token: string, ledger: string, type: string, data: unknown) =>
      expect((await call("POST", `/api/ledgers/${ledger}/events`, token, { id: `tot-${++n}`, type, data })).status).toBe(201);
    const spend = (ledger: string, token: string, currency: string, amount: number, payer: string, parts: string[]) =>
      post(token, ledger, "entry.created", {
        id: `tot-entry-${n}`,
        kind: "expense",
        title: "Dinner",
        date: "2026-11-20",
        currency,
        amount,
        rate: null,
        payers: [{ member: payer, amount }],
        split: { mode: "equal", parts: parts.map((member) => ({ member, value: 1 })) },
        category: null,
        note: null,
        photo: null,
      });

    // Noah and Pim each owe Mia 30 euros; Mia owes Noah 5 euros elsewhere and 20 dollars.
    await post(mia, "tot-eur", "ledger.created", {
      kind: "group",
      name: "Dinners",
      currency: "EUR",
      members: [{ id: "m", name: "Mia", user: miaId }, { id: "n", name: "Noah", user: noahId }, { id: "p", name: "Pim", user: pimId }],
    });
    await spend("tot-eur", mia, "EUR", 9000, "m", ["m", "n", "p"]);
    await post(noah, "tot-direct", "ledger.created", {
      kind: "direct",
      name: "",
      currency: "EUR",
      members: [{ id: "n", name: "Noah", user: noahId }, { id: "m", name: "Mia", user: miaId }],
    });
    await spend("tot-direct", noah, "EUR", 1000, "n", ["n", "m"]);
    await post(noah, "tot-usd", "ledger.created", {
      kind: "group",
      name: "Trip",
      currency: "USD",
      members: [{ id: "n", name: "Noah", user: noahId }, { id: "m", name: "Mia", user: miaId }],
    });
    await spend("tot-usd", noah, "USD", 4000, "n", ["n", "m"]);

    const ppl = (await call("GET", "/api/people", mia)).json;
    expect(ppl.map((p: any) => [p.name, p.totals])).toEqual([
      ["Noah", [{ currency: "EUR", amount: 2500 }, { currency: "USD", amount: -2000 }]],
      ["Pim", [{ currency: "EUR", amount: 3000 }]],
    ]);
    // Largest first; the phone shows these as they come.
    expect((await call("GET", "/api/people/totals", mia)).json).toEqual([
      { currency: "EUR", amount: 5500 },
      { currency: "USD", amount: -2000 },
    ]);
    expect((await call("GET", "/api/people/totals", noah)).json).toEqual([
      { currency: "EUR", amount: -2500 },
      { currency: "USD", amount: 2000 },
    ]);
    expect((await call("GET", "/api/people/totals")).status).toBe(401);
  });

  test("photos are JPEG only and members only", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    expect((await call("PUT", "/api/photos/photo-0001?ledger=ledger-1", anna, jpeg, { "content-type": "image/jpeg" })).status).toBe(201);
    expect((await call("PUT", "/api/photos/photo-0002?ledger=ledger-1", anna, new Uint8Array([1, 2, 3, 4]))).status).toBe(415);
    expect((await call("GET", "/api/photos/photo-0001", bob)).status).toBe(200);
  });

  test("auto rules add entries once", async () => {
    const L = "ledger-1";
    const r = await call("POST", `/api/ledgers/${L}/events`, anna, {
      id: "ev-r1",
      type: "rule.created",
      data: {
        id: "rule-1",
        mode: "auto",
        every: "month",
        interval: 1,
        start: "2026-01-01",
        end: null,
        template: {
          kind: "expense",
          title: "Netflix",
          currency: "EUR",
          amount: 1799,
          rate: null,
          payers: [{ member: "ma", amount: 1799 }],
          split: { mode: "equal", parts: [{ member: "ma" }, { member: "mb" }] },
          category: "bills",
          note: null,
          photo: null,
        },
      },
    });
    expect(r.status).toBe(201);
    const day = new Date();
    day.setMonth(day.getMonth() + 2);
    const iso = day.toISOString().slice(0, 10);
    const n = runAutoRules(store, iso);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(runAutoRules(store, iso)).toBe(0);
  });

  test("admin", async () => {
    const r = await call("POST", "/api/admin/users", anna, { name: "Dana" });
    expect(r.status).toBe(201);
    expect(r.json.invite_url).toStartWith("https://split.test/invite/");
    expect((await call("POST", "/api/admin/users", bob, { name: "X" })).status).toBe(403);
  });

  test("admin creates a user with an email", async () => {
    const r = await call("POST", "/api/admin/users", anna, { name: "Eva", email: " Eva@Example.org ", admin: true });
    expect(r.status).toBe(201);
    expect(r.json.user.email).toBe("eva@example.org");
    expect(r.json.user.admin).toBe(true);
    const before = store.users().length;
    // A taken or broken email is refused before any account is made.
    expect((await call("POST", "/api/admin/users", anna, { name: "Eva 2", email: "eva@example.org" })).status).toBe(409);
    expect((await call("POST", "/api/admin/users", anna, { name: "Eva 3", email: "not-an-email" })).status).toBe(422);
    expect(store.users().length).toBe(before);
  });

  test("one colour per account: default, a seed, or system colours from a phone", async () => {
    const second = store.createInvite(annaId);
    const other = (await call("POST", "/api/pair", undefined, { token: second, device_name: "tablet" })).json.token as string;
    expect((await call("GET", "/api/me/accent", anna)).json).toEqual({ mode: "default", accent: null, light: null, dark: null, device: null, seed: null, phone: null });

    // A seed is the account's, so every device of Anna gets it.
    const r = await call("PUT", "/api/me/accent", anna, { accent: "#1E88E5" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ mode: "seed", accent: "1e88e5", device: null });
    expect(r.json.light).toEqual(palette("#1e88e5", false));
    expect((await call("GET", "/api/me/accent", other)).json).toEqual(r.json);
    // Apps from 0.2 read the colour from their device row.
    expect((await call("GET", "/api/me/devices", other)).json.find((d: any) => d.current).accent).toBe("1e88e5");
    // The default colour and null both mean no accent.
    expect((await call("PUT", "/api/me/accent", anna, { accent: "1e7a5f" })).json.mode).toBe("default");
    expect((await call("PUT", "/api/me/accent", anna, { accent: null })).json.accent).toBeNull();
    expect((await call("PUT", "/api/me/accent", anna, { accent: "blue" })).status).toBe(422);
    expect((await call("PUT", "/api/me/accent", undefined, { accent: "1e88e5" })).status).toBe(401);

    // System colours: every role, light and dark, as the phone read them. The other device renders them.
    const light = wallpaper("#3a5f8c");
    const dark = wallpaper("#a8c8ff");
    const sys = await call("PUT", "/api/me/accent/system", anna, { light, dark });
    expect(sys.status).toBe(200);
    expect(sys.json.mode).toBe("system");
    expect(sys.json.accent).toBeNull();
    expect(sys.json.light.primary).toBe("#3a5f8c");
    expect(sys.json.dark.surface).toBe("#a8c8ff");
    // Money keeps the default greens.
    expect(sys.json.light.positive).toBe(palette(SEED, false).positive);
    expect(sys.json.dark.onPositiveContainer).toBe(palette(SEED, true).onPositiveContainer);
    expect(sys.json.device).toMatchObject({ name: "test", current: true });
    const seen = (await call("GET", "/api/me/accent", other)).json;
    expect(seen.light).toEqual(sys.json.light);
    expect(seen.device).toMatchObject({ name: "test", current: false });
    expect((await call("GET", "/api/me/devices", other)).json.find((d: any) => d.current).accent).toBeNull();

    // Only the known roles, all of them, as #rrggbb, light and dark both.
    const bad = [
      { light, dark: { ...dark, primary: "blue" } },
      { light: { ...light, sparkle: "#ffffff" }, dark },
      { light: { ...light, primary: "#12345" }, dark },
      { light: (({ surfaceDim: _s, ...rest }) => rest)(light), dark },
      { light },
      { light, dark: [] },
      {},
    ];
    for (const body of bad) expect((await call("PUT", "/api/me/accent/system", anna, body)).status).toBe(422);
    expect((await call("GET", "/api/me/accent", anna)).json.light.primary).toBe("#3a5f8c");

    // A seed from any device shows instead; the phone colours stay stored, to switch back to.
    const seeded = (await call("PUT", "/api/me/accent", other, { accent: "d81b60" })).json;
    expect(seeded).toMatchObject({ mode: "seed", accent: "d81b60", seed: "d81b60", device: null, phone: { name: "test", current: false, primary: "#3a5f8c" } });
    expect((await call("GET", "/api/me/accent", anna)).json).toMatchObject({ mode: "seed", phone: { name: "test", current: true } });
    // The phone sends new colours as its wallpaper changes; they don't take over from the seed.
    const quiet = await call("PUT", "/api/me/accent/system", anna, { light: wallpaper("#445566"), dark, select: false });
    expect(quiet.json).toMatchObject({ mode: "seed", accent: "d81b60", phone: { primary: "#445566" } });
    // Back to them from anywhere, the website or a phone, without a wallpaper at hand.
    const back = await call("PUT", "/api/me/accent", other, { mode: "system" });
    expect(back.json).toMatchObject({ mode: "system", accent: null, seed: "d81b60", device: { name: "test", current: false } });
    expect(back.json.light.primary).toBe("#445566");
    // An app from 0.4 sends them to use them.
    await call("PUT", "/api/me/accent", anna, { accent: "d81b60" });
    expect((await call("PUT", "/api/me/accent/system", anna, { light, dark })).json.mode).toBe("system");
    await call("PUT", "/api/me/accent", anna, { accent: null });
    expect((await call("GET", "/api/me/accent", anna)).json).toMatchObject({ mode: "default", seed: null, phone: { primary: "#3a5f8c" } });

    // An account with no colour of its own yet takes the first phone colours sent; one without
    // phone colours can't switch to them.
    const zed = await pair("Zed");
    const none = await call("PUT", "/api/me/accent", zed.token, { mode: "system" });
    expect(none.status).toBe(409);
    expect(none.json.error).toBe("no_phone_colours");
    expect((await call("PUT", "/api/me/accent/system", zed.token, { light, dark, select: false })).json.mode).toBe("system");
    await call("PUT", "/api/me/accent", zed.token, { accent: null });
    expect((await call("PUT", "/api/me/accent/system", zed.token, { light, dark, select: false })).json.mode).toBe("default");

    // The palette needs no token and caches for good.
    const p = await call("GET", "/api/theme/1e88e5");
    expect(p.status).toBe(200);
    expect(p.res.headers.get("cache-control")).toContain("immutable");
    expect(p.json.accent).toBe("1e88e5");
    for (const scheme of [p.json.light, p.json.dark]) {
      expect(scheme.primary).toMatch(/^#[0-9a-f]{6}$/);
      expect(scheme.surfaceContainerHighest).toMatch(/^#[0-9a-f]{6}$/);
      expect(scheme.positive).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(p.json.light.primary).not.toBe(p.json.dark.primary);
    expect((await call("GET", "/api/theme/1E88E5")).status).not.toBe(200);
    expect((await call("GET", "/api/theme/12345")).status).not.toBe(200);
  });

  test("the colour moves from the most recently seen device to the account, once", () => {
    const d = mkdtempSync(join(tmpdir(), "splititer-migrate-"));
    const s = new Store(d);
    const u = s.createUser("Old", false);
    const plain = s.createUser("Plain", false);
    const dev = (id: string, user: string, seen: string | null, accent: string | null) =>
      s.db
        .query("INSERT INTO devices (id, user_id, name, token_hash, created_at, last_seen_at, accent) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, user, id, "hash-" + id, "2026-01-01T00:00:00Z", seen, accent);
    dev("phone", u.id, "2026-11-01T00:00:00Z", "1e88e5");
    dev("laptop", u.id, "2026-11-20T00:00:00Z", "d81b60");
    dev("tablet", u.id, "2026-11-29T00:00:00Z", null);
    dev("old", u.id, "2025-01-01T00:00:00Z", "795548");
    dev("plain-phone", plain.id, "2026-11-29T00:00:00Z", null);
    // Back to how a 0.2 database looks: no colour columns on users.
    for (const col of ["accent", "system_colours", "system_device", "colour_mode"]) s.db.exec(`ALTER TABLE users DROP COLUMN ${col}`);
    s.db.close();

    const after = new Store(d);
    expect(after.colour(u.id)).toEqual({ mode: "seed", accent: "d81b60" });
    expect(after.colour(plain.id)).toEqual({ mode: "default" });
    // The device column stays, and opening again changes nothing.
    after.setSeed(u.id, "00838f");
    after.db.close();
    const again = new Store(d);
    expect(again.colour(u.id)).toEqual({ mode: "seed", accent: "00838f" });
    expect((again.db.query("SELECT accent FROM devices WHERE id = 'laptop'").get() as any).accent).toBe("d81b60");
  });

  test("events are append-only in the database", () => {
    expect(() => store.db.exec("DELETE FROM events")).toThrow();
    expect(() => store.db.exec("UPDATE events SET type = 'x'")).toThrow();
  });

  test("assetlinks and health", async () => {
    const a = await call("GET", "/.well-known/assetlinks.json");
    expect(a.json[0].target.package_name).toBe("nl.staninna.splititer");
    expect((await call("GET", "/healthz")).status).toBe(200);
  });

  test("cross-site form posts are refused", async () => {
    const r = await call("POST", "/api/me/invite", undefined, {}, { origin: "https://evil.example" });
    expect(r.status).toBe(403);
  });
});

describe("groups", () => {
  // Pairs through the store, so these tests stay clear of the pairing rate limit; with a
  // password, so the account skips setup.
  const pair = async (name: string) => {
    const u = store.createUser(name, false);
    await store.setPassword(u.id, "test-password");
    return { token: store.redeemInvite(store.createInvite(u.id), "test")!.token, id: u.id };
  };
  const created = (name: string, members: { id: string; name: string; user: string | null }[]) => ({
    id: crypto.randomUUID(),
    type: "ledger.created",
    data: { kind: "group", name, currency: "EUR", members },
  });
  const expense = (parts: string[]) => ({
    id: crypto.randomUUID(),
    type: "entry.created",
    data: {
      id: crypto.randomUUID(),
      kind: "expense",
      title: "Bread",
      date: "2026-11-20",
      currency: "EUR",
      amount: 600,
      rate: null,
      payers: [{ member: parts[0], amount: 600 }],
      split: { mode: "equal", parts: parts.map((member) => ({ member, value: 1 })) },
      category: null,
      note: null,
      photo: null,
    },
  });

  test("admins make, rename and delete groups, and put people in and out", async () => {
    const { id: kim } = await pair("Kim");
    expect((await call("POST", "/api/admin/groups", bob, { name: "Nope" })).status).toBe(403);
    expect((await call("GET", "/api/admin/groups", bob)).status).toBe(403);
    expect((await call("POST", "/api/admin/groups", anna, { name: "  " })).status).toBe(422);
    const g = await call("POST", "/api/admin/groups", anna, { name: "Climbing" });
    expect(g.status).toBe(201);
    expect(g.json).toMatchObject({ name: "Climbing", users: [] });
    expect((await call("POST", `/api/admin/groups/${g.json.id}`, anna, { name: "Bouldering" })).json.name).toBe("Bouldering");
    expect((await call("POST", `/api/admin/groups/${g.json.id}/users`, anna, { user: "nobody" })).status).toBe(404);
    const added = await call("POST", `/api/admin/groups/${g.json.id}/users`, anna, { user: kim });
    expect(added.json.users).toEqual([{ id: kim, name: "Kim" }]);
    // Twice is harmless.
    await call("POST", `/api/admin/groups/${g.json.id}/users`, anna, { user: kim });
    const rows = (await call("GET", "/api/admin/users", anna)).json;
    expect(rows.find((u: any) => u.id === kim).groups).toEqual([{ id: g.json.id, name: "Bouldering" }]);
    expect(rows.find((u: any) => u.id === bobId).groups).toEqual([]);
    expect((await call("DELETE", `/api/admin/groups/${g.json.id}/users/${kim}`, anna)).json.users).toEqual([]);
    expect((await call("DELETE", `/api/admin/groups/${g.json.id}`, anna)).status).toBe(200);
    expect((await call("DELETE", `/api/admin/groups/${g.json.id}`, anna)).status).toBe(404);
    expect((await call("GET", "/api/admin/groups", anna)).json.some((x: any) => x.id === g.json.id)).toBe(false);
  });

  test("people see only accounts that share a group; admins see everyone; no group sees nobody", async () => {
    const gina = await pair("Gina");
    const hugo = await pair("Hugo");
    const ivy = await pair("Ivy");
    const g = (await call("POST", "/api/admin/groups", anna, { name: "Flat" })).json;
    await call("POST", `/api/admin/groups/${g.id}/users`, anna, { user: gina.id });
    await call("POST", `/api/admin/groups/${g.id}/users`, anna, { user: hugo.id });

    expect((await call("GET", "/api/users", gina.token)).json).toEqual([{ id: hugo.id, name: "Hugo" }]);
    expect((await call("GET", "/api/users", ivy.token)).json).toEqual([]);
    const all = (await call("GET", "/api/users", anna)).json.map((u: any) => u.id);
    expect(all).toEqual(expect.arrayContaining([gina.id, hugo.id, ivy.id, bobId]));
    expect(all).not.toContain(annaId);
    // A disabled account is nobody's to pick.
    store.updateUser(hugo.id, { disabled: true });
    expect((await call("GET", "/api/users", gina.token)).json).toEqual([]);
    store.updateUser(hugo.id, { disabled: false });
  });

  test("the server refuses unseen people, and members already in a ledger stay", async () => {
    const lena = await pair("Lena");
    const max = await pair("Max");
    const noor = await pair("Noor");
    const g = (await call("POST", "/api/admin/groups", anna, { name: "Lena and Max" })).json;
    await call("POST", `/api/admin/groups/${g.id}/users`, anna, { user: lena.id });
    await call("POST", `/api/admin/groups/${g.id}/users`, anna, { user: max.id });
    const post = (ledger: string, token: string, ev: unknown) => call("POST", `/api/ledgers/${ledger}/events`, token, ev);

    // Lena may start a ledger with Max, not with Noor.
    const shared = "groups-shared";
    expect((await post(shared, lena.token, created("Rent", [{ id: "l", name: "Lena", user: lena.id }, { id: "x", name: "Max", user: max.id }]))).status).toBe(201);
    const refused = await post("groups-refused", lena.token, created("Nope", [{ id: "l", name: "Lena", user: lena.id }, { id: "n", name: "Noor", user: noor.id }]));
    expect(refused.status).toBe(403);
    expect(refused.json.error).toBe("not_visible");
    expect(store.ledgers.has("groups-refused")).toBe(false);
    // Nor add her later. Guests are gone, so there is no guest to link to her either.
    expect((await post(shared, lena.token, { id: crypto.randomUUID(), type: "member.added", data: { id: "n", name: "Noor", user: noor.id } })).status).toBe(403);
    expect((await post(shared, lena.token, { id: crypto.randomUUID(), type: "member.added", data: { id: "guest", name: "Guest", user: null } })).status).toBe(422);
    expect((await post(shared, lena.token, { id: crypto.randomUUID(), type: "member.linked", data: { id: "l", user: noor.id } })).status).toBe(422);
    expect(store.ledgers.get(shared)!.members.some((m) => m.user === noor.id)).toBe(false);

    // An admin can put Noor in with Lena. From then on they work together in that ledger as before.
    const mixed = "groups-mixed";
    expect(
      (
        await post(mixed, anna, created("Party", [
          { id: "a", name: "Anna", user: annaId },
          { id: "l", name: "Lena", user: lena.id },
          { id: "n", name: "Noor", user: noor.id },
        ]))
      ).status,
    ).toBe(201);
    const seen = (await call("GET", `/api/ledgers/${mixed}`, lena.token)).json;
    expect(seen.members.map((m: any) => m.name)).toEqual(["Anna", "Lena", "Noor"]);
    expect((await post(mixed, lena.token, expense(["l", "n"]))).status).toBe(201);
    expect((await call("GET", "/api/people", lena.token)).json.some((p: any) => p.user === noor.id)).toBe(true);
    expect((await call("GET", "/api/users", lena.token)).json.some((u: any) => u.id === noor.id)).toBe(false);

    // Taking Max out of the group hides him from new ledgers only.
    await call("DELETE", `/api/admin/groups/${g.id}/users/${max.id}`, anna);
    expect((await call("GET", "/api/users", lena.token)).json).toEqual([]);
    expect((await post(shared, lena.token, expense(["l", "x"]))).status).toBe(201);
    expect((await call("GET", `/api/ledgers/${shared}`, lena.token)).json.members.some((m: any) => m.name === "Max")).toBe(true);
    // Lena takes Noor out and brings her back; she was a member already, so that is no new pick.
    const settled = "groups-settled";
    await post(settled, anna, created("Lunch", [
      { id: "a", name: "Anna", user: annaId },
      { id: "l", name: "Lena", user: lena.id },
      { id: "n", name: "Noor", user: noor.id },
    ]));
    expect((await post(settled, lena.token, { id: crypto.randomUUID(), type: "member.left", data: { id: "n" } })).status).toBe(201);
    expect((await post(settled, lena.token, { id: crypto.randomUUID(), type: "member.rejoined", data: { id: "n" } })).status).toBe(201);
  });
});

describe("startup", () => {
  test("push sets up VAPID keys and the server module graph loads", async () => {
    const { setupPush } = await import("../src/push");
    const key = setupPush(store, "https://split.test");
    expect(key.length).toBeGreaterThan(40);
    expect(setupPush(store, "https://split.test")).toBe(key);
  });
});

describe("main", () => {
  test("the real entry point boots and answers health checks", async () => {
    const data = mkdtempSync(join(tmpdir(), "splititer-boot-"));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const proc = Bun.spawn(["bun", "src/main.ts"], {
      cwd: join(import.meta.dir, ".."),
      env: { ...process.env, DATA_DIR: data, PORT: String(port), PUBLIC_URL: "https://split.test" },
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      let ok = false;
      for (let i = 0; i < 50 && !ok; i++) {
        await Bun.sleep(100);
        ok = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false);
      }
      expect(ok).toBe(true);
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 15000);
});

describe("passwords", () => {
  test("login, change password, admin reset", async () => {
    const u = store.createUser("Pia", false);
    store.setEmail(u.id, "Pia@Example.org");
    await store.setPassword(u.id, "first-password");
    expect((await call("POST", "/api/login", undefined, { email: "pia@example.org", password: "nope-nope" })).status).toBe(401);
    const ok = await call("POST", "/api/login", undefined, { email: "PIA@example.org", password: "first-password" });
    expect(ok.status).toBe(200);
    const tok = ok.json.token;
    expect(ok.json.user.has_password).toBe(true);
    expect((await call("POST", "/api/me/password", tok, { current: "wrong", new: "second-password" })).status).toBe(403);
    expect((await call("POST", "/api/me/password", tok, { current: "first-password", new: "short" })).status).toBe(422);
    expect((await call("POST", "/api/me/password", tok, { current: "first-password", new: "second-password" })).status).toBe(200);
    expect((await call("POST", "/api/login", undefined, { email: "pia@example.org", password: "second-password" })).status).toBe(200);
    // Admins can't set a password, only hand out a reset link.
    await call("POST", `/api/admin/users/${u.id}`, anna, { password: "admin-set-pass" });
    expect((await call("POST", "/api/login", undefined, { email: "pia@example.org", password: "admin-set-pass" })).status).toBe(401);
    const link = await call("POST", `/api/admin/users/${u.id}/reset`, anna);
    expect(link.json.reset_url).toStartWith("https://split.test/reset/");
    const token = link.json.reset_url.split("/").pop();
    expect((await call("POST", "/api/reset", undefined, { token, password: "short" })).status).toBe(422);
    const done = await call("POST", "/api/reset", undefined, { token, password: "my-own-choice" });
    expect(done.status).toBe(200);
    expect(JSON.stringify(done.json)).not.toContain("argon2");
    expect((await call("POST", "/api/reset", undefined, { token, password: "again-again" })).status).toBe(400);
    expect((await call("POST", "/api/login", undefined, { email: "pia@example.org", password: "my-own-choice" })).status).toBe(200);
    // A reset link is not a pairing link.
    const other = await call("POST", `/api/admin/users/${u.id}/reset`, anna);
    expect((await call("POST", "/api/pair", undefined, { token: other.json.reset_url.split("/").pop() })).status).toBe(400);
  });
});

describe("sign-in names and setup", () => {
  // Each test signs in from its own address, clear of the per-address login limit.
  let n = 0;
  const from = () => ({ "cf-connecting-ip": `10.0.0.${++n}` });
  const login = (body: Record<string, string>) => call("POST", "/api/login", undefined, body, from());
  /** A new account without a password, paired on one device. */
  const fresh = (name: string) => {
    const u = store.createUser(name, false);
    return { id: u.id, token: store.redeemInvite(store.createInvite(u.id), "phone")!.token };
  };

  test("an account without a password gets 403 setup_required everywhere but setup", async () => {
    const q = fresh("Quinn");
    const me = await call("GET", "/api/me", q.token);
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ has_password: false, setup_required: true, email: null, alias: null });
    for (const [method, path] of [
      ["GET", "/api/ledgers"],
      ["GET", "/api/people"],
      ["GET", "/api/me/devices"],
      ["POST", "/api/me/invite"],
      ["PATCH", "/api/me"],
      ["GET", "/api/stream"],
    ]) {
      const r = await call(method, path, q.token, method === "GET" ? undefined : {});
      expect({ path, status: r.status, error: r.json?.error }).toEqual({ path, status: 403, error: "setup_required" });
    }
    const r = await call("GET", "/api/ledgers", q.token);
    expect(r.json.message).toContain("https://split.test");
    // The message follows the language, for apps that show it as it comes.
    expect((await call("GET", "/api/ledgers", q.token, undefined, { "accept-language": "nl" })).json.message).toContain("Maak eerst je account af");
    expect((await call("GET", "/api/me/accent", q.token)).status).toBe(200);
    // Without a sign-in name a password alone can't finish setup.
    expect((await call("POST", "/api/me/password", q.token, { new: "long-enough" })).json.error).toBe("setup_required");
    // Signing out works.
    expect((await call("POST", "/api/logout", q.token)).status).toBe(200);
    expect((await call("GET", "/api/me", q.token)).status).toBe(401);
  });

  test("finishing setup with an alias, then signing in with it", async () => {
    const r = fresh("Rik");
    const setup = (body: unknown) => call("POST", "/api/me/setup", r.token, body);
    expect((await setup({ alias: "rik", password: "short" })).json.error).toBe("invalid_password");
    expect((await setup({ password: "long-enough" })).json.error).toBe("name_required");
    expect((await setup({ alias: "rik@home", password: "long-enough" })).json.error).toBe("invalid_alias");
    expect((await setup({ alias: "ri", password: "long-enough" })).json.error).toBe("invalid_alias");
    expect((await setup({ email: "not-an-email", password: "long-enough" })).json.error).toBe("invalid_email");
    expect(store.user(r.id)).toMatchObject({ has_password: false, alias: null, email: null });

    const done = await setup({ alias: " Rik.B ", password: "long-enough" });
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ alias: "rik.b", has_password: true, setup_required: false });
    expect((await call("GET", "/api/ledgers", r.token)).status).toBe(200);
    expect((await setup({ alias: "rik", password: "long-enough" })).json.error).toBe("already_set_up");

    expect((await login({ login: "RIK.B", password: "wrong-one" })).status).toBe(401);
    const ok = await login({ login: "RIK.B", password: "long-enough", device_name: "laptop" });
    expect(ok.status).toBe(200);
    expect(ok.json.user).toMatchObject({ id: r.id, setup_required: false });
  });

  test("email sign-in, and the old {email} field with an email or an alias", async () => {
    const s = fresh("Sanne");
    store.setEmail(s.id, "sanne@example.org");
    // An app from 0.4 sets a password on its profile; with the admin's email that finishes setup.
    expect((await call("POST", "/api/me/password", s.token, { new: "sannes-password" })).status).toBe(200);
    expect((await call("GET", "/api/me", s.token)).json.setup_required).toBe(false);
    expect((await call("PATCH", "/api/me", s.token, { alias: "sanne" })).json.alias).toBe("sanne");

    expect((await login({ login: "Sanne@Example.org", password: "sannes-password" })).status).toBe(200);
    expect((await login({ email: "sanne@example.org", password: "sannes-password" })).status).toBe(200);
    expect((await login({ email: "sanne", password: "sannes-password" })).status).toBe(200);
    expect((await login({ email: "sanne", password: "wrong-password" })).json.error).toBe("invalid_login");
  });

  test("setup keeps an email an admin set, next to a new alias", async () => {
    const t = fresh("Tom");
    store.setEmail(t.id, "tom@example.org");
    const done = await call("POST", "/api/me/setup", t.token, { email: "other@example.org", alias: "tommy", password: "toms-password" });
    expect(done.json).toMatchObject({ email: "tom@example.org", alias: "tommy", setup_required: false });
  });

  test("a duplicate alias is refused, whatever its case", async () => {
    const u = fresh("Uma");
    expect((await call("POST", "/api/me/setup", u.token, { alias: "uma", password: "umas-password" })).status).toBe(200);
    const v = fresh("Vera");
    const taken = await call("POST", "/api/me/setup", v.token, { alias: "UMA", password: "veras-password" });
    expect(taken.status).toBe(409);
    expect(taken.json.error).toBe("alias_taken");
    expect(store.user(v.id)!.has_password).toBe(false);
    expect((await call("POST", "/api/me/setup", v.token, { alias: "vera", password: "veras-password" })).status).toBe(200);
    expect((await call("PATCH", "/api/me", v.token, { alias: "Uma" })).status).toBe(409);
    expect((await call("POST", `/api/admin/users/${v.id}`, anna, { alias: "uma" })).json.error).toBe("alias_taken");
    // Keeping your own alias is fine; dropping your only sign-in name is not.
    expect((await call("PATCH", "/api/me", v.token, { alias: "VERA" })).status).toBe(200);
    expect((await call("PATCH", "/api/me", v.token, { alias: null })).json.error).toBe("name_required");
    // Admins set and clear it, as with email, but someone with a password keeps one of the two.
    expect((await call("POST", `/api/admin/users/${v.id}`, anna, { alias: "vera.v" })).json.alias).toBe("vera.v");
    const alone = await call("POST", `/api/admin/users/${v.id}`, anna, { alias: null });
    expect(alone.status).toBe(422);
    expect(alone.json.error).toBe("name_required");
    expect(alone.json.message).toContain("password");
    expect(store.user(v.id)!.alias).toBe("vera.v");
    expect((await call("POST", `/api/admin/users/${v.id}`, anna, { email: null, alias: null })).status).toBe(422);
    expect((await call("POST", `/api/admin/users/${v.id}`, anna, { email: "vera@example.org", alias: null })).json).toMatchObject({ alias: null, email: "vera@example.org" });
    expect((await call("POST", `/api/admin/users/${v.id}`, anna, { email: null })).status).toBe(422);
    // Without a password there is nothing to sign in to yet, so both may go.
    const x = store.createUser("Xan", false);
    store.setEmail(x.id, "xan@example.org");
    expect((await call("POST", `/api/admin/users/${x.id}`, anna, { email: null })).json.email).toBeNull();
  });

  test("an account with a password skips setup, also on a new pairing link", async () => {
    const w = store.createUser("Wim", false);
    store.setAlias(w.id, "wim");
    await store.setPassword(w.id, "wims-password");
    const paired = await call("POST", "/api/pair", undefined, { token: store.createInvite(w.id), device_name: "tablet" }, from());
    expect(paired.json.user).toMatchObject({ setup_required: false, has_password: true });
    expect((await call("GET", "/api/ledgers", paired.json.token)).status).toBe(200);
    // Pairing another device of your own keeps working.
    expect((await call("POST", "/api/me/invite", paired.json.token)).json.url).toStartWith("https://split.test/invite/");
  });

  test("a reset link sets the password, which ends setup", async () => {
    const x = fresh("Xan");
    store.setAlias(x.id, "xan");
    const link = await call("POST", `/api/admin/users/${x.id}/reset`, anna);
    const token = link.json.reset_url.split("/").pop();
    const r = await call("POST", "/api/reset", undefined, { token, password: "xans-password" }, from());
    expect(r.status).toBe(200);
    expect(r.json.user.setup_required).toBe(false);
    // Both the new device and the one paired before get through now.
    expect((await call("GET", "/api/ledgers", r.json.token)).status).toBe(200);
    expect((await call("GET", "/api/ledgers", x.token)).status).toBe(200);
    expect((await login({ login: "xan", password: "xans-password" })).status).toBe(200);
  });

  test("the alias column comes with the migration, once", () => {
    const d = mkdtempSync(join(tmpdir(), "splititer-alias-"));
    const s = new Store(d);
    const u = s.createUser("Old", false);
    s.db.exec("DROP INDEX users_alias");
    s.db.exec("ALTER TABLE users DROP COLUMN alias");
    s.db.close();
    const after = new Store(d);
    expect(after.user(u.id)).toMatchObject({ alias: null, has_password: false });
    after.setAlias(u.id, "old");
    after.db.close();
    expect(new Store(d).userByLogin("OLD")!.id).toBe(u.id);
  });
});

describe("invites", () => {
  let n = 0;
  const from = () => ({ "cf-connecting-ip": `10.1.0.${++n}` });
  const pairWith = (url: string, device = "phone") => call("POST", "/api/pair", undefined, { token: url.split("/").pop(), device_name: device }, from());
  const row = async (id: string) => (await call("GET", "/api/admin/users", anna)).json.find((u: any) => u.id === id);

  test("an invite for a new account never ends on its own, and works on every device until they join", async () => {
    const made = await call("POST", "/api/admin/users", anna, { name: "Roos" });
    const id = made.json.user.id;
    const url: string = made.json.invite_url;
    // Before it is used, anyone with the link sees who it is for and who sent it.
    const info = await call("GET", `/api/invite/${url.split("/").pop()}`, undefined, undefined, from());
    expect(info.json).toEqual({ name: "Roos", invited_by: "Anna", joined: false });
    // A year from now it still works: an invite has no end date.
    const stored = store.db.query("SELECT expires_at FROM invites WHERE user_id = ? AND used_at IS NULL").get(id) as any;
    expect(stored.expires_at > new Date(Date.now() + 365 * 86400_000).toISOString()).toBe(true);
    // The admin sees the same link again, and Roos as invited, before the people who joined.
    const r = await row(id);
    expect(r).toMatchObject({ status: "invited", last_seen_at: null, invite: { url, invited_by: "Anna" } });
    const list = (await call("GET", "/api/admin/users", anna)).json as any[];
    expect(list.findIndex((u) => u.id === id)).toBeLessThan(list.findIndex((u) => u.id === annaId));

    // Opened in the browser and in the app: both pair, the link keeps working.
    const browser = await pairWith(url, "browser");
    const phone = await pairWith(url, "phone");
    expect([browser.status, phone.status]).toEqual([200, 200]);
    expect((await row(id)).invite.url).toBe(url);
    expect((await row(id)).last_seen_at).not.toBeNull();

    // Joining (setup) ends it, and the token is gone from the database.
    expect((await call("POST", "/api/me/setup", phone.json.token, { alias: "roos", password: "roos-password" })).status).toBe(200);
    expect((await pairWith(url)).status).toBe(400);
    expect((await call("GET", `/api/invite/${url.split("/").pop()}`, undefined, undefined, from())).status).toBe(404);
    expect(await row(id)).toMatchObject({ status: "joined", invite: null });
    expect(store.db.query("SELECT COUNT(*) AS n FROM invites WHERE user_id = ? AND token IS NOT NULL").get(id)).toEqual({ n: 0 });
  });

  test("a new invite ends the old one, and cancelling ends it with nothing in its place", async () => {
    const made = await call("POST", "/api/admin/users", anna, { name: "Sem" });
    const id = made.json.user.id;
    const again = await call("POST", `/api/admin/users/${id}/invite`, anna);
    expect(again.json.expires_at).toBeNull();
    expect((await pairWith(made.json.invite_url)).status).toBe(400);
    expect((await row(id)).invite.url).toBe(again.json.invite_url);

    expect((await call("DELETE", `/api/admin/users/${id}/invite`, anna)).status).toBe(200);
    expect((await pairWith(again.json.invite_url)).status).toBe(400);
    expect(await row(id)).toMatchObject({ status: "invited", invite: null });
    expect((await call("DELETE", `/api/admin/users/${id}/invite`, anna)).status).toBe(404);
    // Only admins cancel or see invites.
    expect((await call("DELETE", `/api/admin/users/${id}/invite`, bob)).status).toBe(403);
    expect((await call("GET", "/api/admin/users", bob)).status).toBe(403);
  });

  test("a link for another device of someone who joined is single use and ends after a day", async () => {
    const own = await call("POST", "/api/me/invite", bob);
    const day = Date.parse(own.json.expires_at) - Date.now();
    expect(day).toBeGreaterThan(23 * 3600_000);
    expect(day).toBeLessThanOrEqual(24 * 3600_000);
    const token = own.json.url.split("/").pop();
    expect((await call("GET", `/api/invite/${token}`, undefined, undefined, from())).json).toEqual({ name: "Bob", invited_by: null, joined: true });
    expect((await pairWith(own.json.url)).status).toBe(200);
    expect((await pairWith(own.json.url)).status).toBe(400);
    // An admin's link for a joined account is the same kind, and never shown again.
    const theirs = await call("POST", `/api/admin/users/${bobId}/invite`, anna);
    expect(theirs.json.expires_at).not.toBeNull();
    expect((await row(bobId)).invite).toBeNull();
    // Cancelling is for invites; someone who joined has none.
    expect((await call("DELETE", `/api/admin/users/${bobId}/invite`, anna)).status).toBe(404);
    expect((await pairWith(theirs.json.invite_url)).status).toBe(200);
  });

  test("an unknown link says so", async () => {
    expect((await call("GET", "/api/invite/nope", undefined, undefined, from())).json.error).toBe("invalid_invite");
  });

  test("disabled people are listed last", async () => {
    const made = await call("POST", "/api/admin/users", anna, { name: "Aaron" });
    await call("POST", `/api/admin/users/${made.json.user.id}`, anna, { disabled: true });
    const list = (await call("GET", "/api/admin/users", anna)).json as any[];
    expect(list.at(-1)).toMatchObject({ id: made.json.user.id, status: "disabled" });
    const rank = list.map((u) => ["invited", "joined", "disabled"].indexOf(u.status));
    expect(rank).toEqual([...rank].sort());
  });

  test("the invite columns come with the migration, and old pending links keep working", () => {
    const d = mkdtempSync(join(tmpdir(), "splititer-invites-"));
    const s = new Store(d);
    const u = s.createUser("Old", false);
    const token = s.createInvite(u.id);
    s.db.exec("ALTER TABLE invites DROP COLUMN token");
    s.db.exec("ALTER TABLE invites DROP COLUMN invited_by");
    s.db.close();
    const after = new Store(d);
    // Hashed only, as before: it still pairs, but there is no link to show again.
    expect(after.inviteUser(token)!.id).toBe(u.id);
    expect(after.pendingInvite(u.id)).toBeNull();
    expect(after.cancelInvite(u.id)).toBe(true);
    expect(after.inviteUser(token)).toBeNull();
  });
});

describe("phone colours, kept apart from the colour in use", () => {
  test("a 0.4 database: whoever had system colours keeps showing them", () => {
    const d = mkdtempSync(join(tmpdir(), "splititer-colour-mode-"));
    const s = new Store(d);
    const sys = s.createUser("Sys", false);
    const seed = s.createUser("Seed", false);
    const light = wallpaper("#123456");
    s.setSystemColours(sys.id, light, light, "phone-1");
    s.setSeed(seed.id, "1e88e5");
    s.db.exec("ALTER TABLE users DROP COLUMN colour_mode");
    s.db.close();
    const after = new Store(d);
    expect(after.colour(sys.id)).toMatchObject({ mode: "system", device: "phone-1" });
    expect(after.colour(seed.id)).toEqual({ mode: "seed", accent: "1e88e5" });
    expect(after.phoneColours(seed.id)).toBeNull();
    after.db.close();
  });
});

describe("devices", () => {
  test("people name their own devices", async () => {
    const mine = (await call("GET", "/api/me/devices", bob)).json as any[];
    const me = mine.find((d) => d.current);
    const r = await call("PATCH", `/api/me/devices/${me.id}`, bob, { name: "  Bob's Pixel  " });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: me.id, name: "Bob's Pixel", current: true });
    expect((await call("GET", "/api/me/devices", bob)).json.find((d: any) => d.id === me.id).name).toBe("Bob's Pixel");
    expect((await call("PATCH", `/api/me/devices/${me.id}`, bob, { name: " " })).status).toBe(422);
    expect((await call("PATCH", `/api/me/devices/${me.id}`, bob, { name: "x".repeat(81) })).status).toBe(422);
    // Not someone else's.
    const annas = (await call("GET", "/api/me/devices", anna)).json[0];
    expect((await call("PATCH", `/api/me/devices/${annas.id}`, bob, { name: "Mine now" })).status).toBe(404);
  });
});

describe("first-run tour", () => {
  // Pairing is rate-limited per address; these come from addresses of their own.
  let n = 0;
  const device = async (userId: string) =>
    (await call("POST", "/api/pair", undefined, { token: store.createInvite(userId), device_name: "test" }, { "cf-connecting-ip": `10.2.0.${++n}` })).json
      .token as string;
  const account = async (name: string) => {
    const u = store.createUser(name, false);
    await store.setPassword(u.id, "test-password");
    return { id: u.id, token: await device(u.id) };
  };

  test("shows once per account, whichever device or browser saw it", async () => {
    const t = await account("Tara");
    expect((await call("GET", "/api/me", t.token)).json.tour_seen).toBe(false);
    const seen = await call("PATCH", "/api/me", t.token, { tour_seen: true });
    expect(seen.status).toBe(200);
    expect(seen.json.tour_seen).toBe(true);
    // A second device of the same account doesn't show it again.
    expect((await call("GET", "/api/me", await device(t.id))).json.tour_seen).toBe(true);
    expect(store.user(t.id)!.tour_seen).toBe(true);
    expect((await call("PATCH", "/api/me", t.token, { tour_seen: "yes" })).status).toBe(422);
    // Another account still has it to come.
    expect((await call("GET", "/api/me", (await account("Uri")).token)).json.tour_seen).toBe(false);
  });
});

describe("categories and deleting a ledger", () => {
  let n = 0;
  const ev = (ledger: string, token: string, type: string, data: unknown) => call("POST", `/api/ledgers/${ledger}/events`, token, { id: `del-${++n}`, type, data });
  const expense = (id: string, category: string | null, amount = 3000) => ({
    id,
    kind: "expense",
    title: "Taxi",
    date: "2026-11-20",
    currency: "EUR",
    amount,
    rate: null,
    payers: [{ member: "a", amount }],
    split: { mode: "equal", parts: [{ member: "a", value: 1 }, { member: "b", value: 1 }, { member: "c", value: 1 }] },
    category,
    note: null,
    photo: null,
  });

  test("a category of the ledger's own changes or goes, and old entries keep it", async () => {
    const L = "cats";
    await ev(L, anna, "ledger.created", { kind: "group", name: "Cats", currency: "EUR", members: [{ id: "a", name: "Anna", user: annaId }, { id: "b", name: "Bob", user: bobId }, { id: "c", name: "Cleo", user: cleoId }] });
    expect((await ev(L, anna, "category.added", { id: "k", name: "Taxi", emoji: "🚕" })).status).toBe(201);
    expect((await ev(L, bob, "entry.created", expense("e1", "k"))).status).toBe(201);
    expect((await ev(L, bob, "category.updated", { id: "k", name: "Cabs", emoji: "🚖" })).status).toBe(201);
    expect((await ev(L, bob, "category.updated", { id: "groceries", name: "Food", emoji: "🍞" })).status).toBe(404);
    expect((await ev(L, anna, "category.removed", { id: "k" })).status).toBe(201);
    const state = (await call("GET", `/api/ledgers/${L}`, anna)).json;
    expect(state.categories.find((c: any) => c.id === "k")).toEqual({ id: "k", name: "Cabs", emoji: "🚖", builtin: false, removed: true });
    expect(state.categories.find((c: any) => c.id === "groceries").removed).toBe(false);
    expect(state.entries[0].category).toBe("k");
    expect(state.activity.slice(0, 2).map((a: any) => a.text)).toEqual(["Anna removed the category 🚖 Cabs", "Bob changed the category to 🚖 Cabs"]);
    const refused = await ev(L, bob, "entry.created", expense("e2", "k"));
    expect(refused.status).toBe(422);
    const stats = (await call("GET", `/api/ledgers/${L}/stats`, anna)).json;
    expect(stats.by_category[0]).toMatchObject({ category: "k", name: "Cabs", emoji: "🚖" });
  });

  test("everyone agrees, then the ledger is gone everywhere, and the CLI brings it back", async () => {
    const L = "doomed";
    await ev(L, anna, "ledger.created", { kind: "group", name: "Doomed", currency: "EUR", members: [{ id: "a", name: "Anna", user: annaId }, { id: "b", name: "Bob", user: bobId }, { id: "c", name: "Cleo", user: cleoId }] });
    // Open balances don't stop it; the clients show them as a warning.
    await ev(L, anna, "entry.created", expense("x", null, 9000));
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
    expect((await call("PUT", `/api/photos/doomed-photo?ledger=${L}`, anna, jpeg, { "content-type": "image/jpeg" })).status).toBe(201);
    const before = (await call("GET", "/api/people/totals", bob)).json;

    expect((await ev(L, bob, "ledger.delete_requested", { id: "req" })).status).toBe(201);
    let state = (await call("GET", `/api/ledgers/${L}`, anna)).json;
    expect(state.delete_request).toMatchObject({ id: "req", by: "b", agreed: ["b"], waiting: ["a", "c"] });
    expect(state.activity[0].text).toBe("Bob asked to delete this ledger");
    expect((await ev(L, anna, "ledger.delete_requested", { id: "req2" })).status).toBe(409);
    expect((await ev(L, anna, "ledger.deleted", {})).status).toBe(422);

    // Cleo has no device; an account that can't answer still counts until it is disabled.
    expect((await ev(L, anna, "ledger.delete_confirmed", { id: "req" })).status).toBe(201);
    state = (await call("GET", `/api/ledgers/${L}`, anna)).json;
    expect(state.delete_request).toMatchObject({ agreed: ["a", "b"], waiting: ["c"] });
    const cleo = store.createInvite(cleoId);
    const cleoToken = (await call("POST", "/api/pair", undefined, { token: cleo, device_name: "cleo" }, { "cf-connecting-ip": "10.9.0.1" })).json.token as string;
    await store.setPassword(cleoId, "cleos-password");
    const seq = store.lastSeq();
    expect((await ev(L, cleoToken, "ledger.delete_confirmed", { id: "req" })).status).toBe(201);
    // The server appended ledger.deleted itself, as SplitIter.
    const last = store.events(L).at(-1)!;
    expect(last).toMatchObject({ type: "ledger.deleted", user: "system" });
    expect(last.seq).toBe(seq + 2);

    for (const token of [anna, bob, cleoToken]) {
      expect((await call("GET", `/api/ledgers/${L}`, token)).status).toBe(404);
      expect(((await call("GET", "/api/ledgers", token)).json as any[]).some((l) => l.id === L)).toBe(false);
      expect((await call("GET", `/api/ledgers/${L}/stats`, token)).status).toBe(404);
      expect((await call("GET", `/api/ledgers/${L}/export.json`, token)).status).toBe(404);
      expect((await call("GET", "/api/photos/doomed-photo", token)).status).toBe(404);
      expect(((await call("GET", "/api/changes?since=0", token)).json.items as any[]).some((i) => i.ledger === L)).toBe(false);
    }
    expect((await ev(L, anna, "entry.created", expense("y", null))).status).toBe(404);
    // Totals leave it out: Bob owed 30 euros in it.
    const after = (await call("GET", "/api/people/totals", bob)).json;
    const eur = (t: any[]) => t.find((x) => x.currency === "EUR")?.amount ?? 0;
    expect(eur(after)).toBe(eur(before) + 3000);
    // The data stays in the log.
    expect(store.events(L).map((e) => e.type)).toEqual(["ledger.created", "entry.created", "ledger.delete_requested", "ledger.delete_confirmed", "ledger.delete_confirmed", "ledger.deleted"]);

    expect(store.deletedLedgers().map((l) => l.id)).toContain(L);
    expect(store.restoreLedger(L)).toBe(true);
    expect(store.restoreLedger(L)).toBe(false);
    state = (await call("GET", `/api/ledgers/${L}`, bob)).json;
    expect(state.delete_request).toBeNull();
    expect(state.activity[0].text).toBe("An admin brought this ledger back");
    expect(eur((await call("GET", "/api/people/totals", bob)).json)).toBe(eur(before));
  });

  test("one 'keep it' ends the request, and so does the asker", async () => {
    const L = "kept";
    await ev(L, anna, "ledger.created", { kind: "direct", name: "", currency: "EUR", members: [{ id: "a", name: "Anna", user: annaId }, { id: "b", name: "Bob", user: bobId }] });
    await ev(L, anna, "ledger.delete_requested", { id: "r1" });
    expect((await ev(L, anna, "ledger.delete_declined", { id: "r1" })).status).toBe(422);
    expect((await ev(L, bob, "ledger.delete_cancelled", { id: "r1" })).status).toBe(403);
    expect((await ev(L, bob, "ledger.delete_declined", { id: "r1" })).status).toBe(201);
    expect((await call("GET", `/api/ledgers/${L}`, anna)).json.delete_request).toBeNull();
    await ev(L, anna, "ledger.delete_requested", { id: "r2" });
    expect((await ev(L, anna, "ledger.delete_cancelled", { id: "r2" })).status).toBe(201);
    // A late answer to an ended request is refused.
    expect((await ev(L, bob, "ledger.delete_confirmed", { id: "r2" })).status).toBe(404);
    expect((await call("GET", `/api/ledgers/${L}`, bob)).status).toBe(200);
    // Someone alone in a ledger deletes it by asking.
    await ev("solo", anna, "ledger.created", { kind: "group", name: "Solo", currency: "EUR", members: [{ id: "a", name: "Anna", user: annaId }] });
    await ev("solo", anna, "ledger.delete_requested", { id: "s" });
    expect((await call("GET", "/api/ledgers/solo", anna)).status).toBe(404);
  });
});
