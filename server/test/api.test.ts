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

async function pair(name: string, admin = false) {
  const u = store.createUser(name, admin);
  const invite = store.createInvite(u.id);
  const r = await call("POST", "/api/pair", undefined, { token: invite, device_name: "test" });
  expect(r.status).toBe(200);
  // The link works once.
  const again = await call("POST", "/api/pair", undefined, { token: invite });
  expect(again.status).toBe(400);
  return { token: r.json.token as string, id: u.id };
}

beforeAll(async () => {
  ({ token: anna, id: annaId } = await pair("Anna", true));
  ({ token: bob, id: bobId } = await pair("Bob"));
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
          { id: "mc", name: "Cleo", user: null },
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
      { from: "mb", to: "ma", amount: 3000 },
      { from: "mc", to: "ma", amount: 3000 },
    ]);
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

    // Noah and the guest Pim each owe Mia 30 euros; Mia owes Noah 5 euros elsewhere and 20 dollars.
    await post(mia, "tot-eur", "ledger.created", {
      kind: "group",
      name: "Dinners",
      currency: "EUR",
      members: [{ id: "m", name: "Mia", user: miaId }, { id: "n", name: "Noah", user: noahId }, { id: "p", name: "Pim", user: null }],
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
    expect((await call("GET", "/api/me/accent", anna)).json).toEqual({ mode: "default", accent: null, light: null, dark: null, device: null });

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

    // A seed from any device replaces system colours.
    expect((await call("PUT", "/api/me/accent", other, { accent: "d81b60" })).json).toMatchObject({ mode: "seed", device: null });
    expect((await call("GET", "/api/me/accent", anna)).json.mode).toBe("seed");
    await call("PUT", "/api/me/accent", anna, { accent: null });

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
    for (const col of ["accent", "system_colours", "system_device"]) s.db.exec(`ALTER TABLE users DROP COLUMN ${col}`);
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
  // Pairs through the store, so these tests stay clear of the pairing rate limit.
  const pair = async (name: string) => {
    const u = store.createUser(name, false);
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
    // Nor add her later, nor link a guest to her.
    expect((await post(shared, lena.token, { id: crypto.randomUUID(), type: "member.added", data: { id: "n", name: "Noor", user: noor.id } })).status).toBe(403);
    expect((await post(shared, lena.token, { id: crypto.randomUUID(), type: "member.added", data: { id: "guest", name: "Guest", user: null } })).status).toBe(201);
    expect((await post(shared, lena.token, { id: crypto.randomUUID(), type: "member.linked", data: { id: "guest", user: noor.id } })).status).toBe(403);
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
