import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app";
import { balances, current } from "../src/domain";
import { wireLive } from "../src/http";
import { Store } from "../src/store";
import { normAccent, SEED, themeCss } from "../src/theme";

const dir = mkdtempSync(join(tmpdir(), "splititer-web-"));
const store = new Store(dir);
wireLive(store);
const app = buildApp(store, { dataDir: dir, publicUrl: "https://split.test", port: 0, androidCertSha256: [], vapidPublic: "k" });

let cookie = "";
const req = async (method: string, path: string, form?: Record<string, string | string[]>) => {
  let body: URLSearchParams | undefined;
  if (form) {
    body = new URLSearchParams();
    for (const [k, v] of Object.entries(form)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  }
  const res = await app.fetch(
    new Request("https://split.test" + path, {
      method,
      headers: { cookie, origin: "https://split.test", ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
      body,
      redirect: "manual",
    }),
  );
  const set = res.headers.get("set-cookie");
  if (set?.startsWith("splititer=")) cookie = set.split(";")[0];
  return { status: res.status, location: res.headers.get("location"), text: await res.text() };
};

describe("website", () => {
  const stan = store.createUser("Stan", true);
  const anna = store.createUser("Anna", false);
  store.setEmail(stan.id, "stan@example.org");

  test("signed out pages redirect to sign-in", async () => {
    expect((await req("GET", "/")).location).toBe("/login");
    const login = await req("GET", "/login");
    expect(login.status).toBe(200);
    expect(login.text).toContain('name="password"');
    expect(login.text).not.toMatch(/forgot/i);
  });

  test("pairing link page needs a click, then signs in", async () => {
    const token = store.createInvite(stan.id, "pair");
    const page = await req("GET", `/invite/${token}`);
    expect(page.text).toContain("Stan");
    // Looking at the page doesn't spend the link.
    expect(store.inviteUser(token, "pair")).not.toBeNull();
    const r = await req("POST", `/invite/${token}`);
    expect(r.location).toBe("/?welcome=1");
    expect(cookie).toStartWith("splititer=");
  });

  let ledgerId = "";

  test("every page renders", async () => {
    for (const p of ["/", "/new", "/new?kind=direct", "/me", "/admin"]) {
      const r = await req("GET", p);
      expect({ p, status: r.status }).toEqual({ p, status: 200 });
    }
    const made = await req("POST", "/new", { kind: "group", name: "Ski", currency: "EUR", users: [anna.id], guests: "Cleo\n" });
    expect(made.status).toBe(303);
    ledgerId = made.location!.split("/").pop()!;
    for (const tab of ["entries", "balances", "activity", "stats", "more"]) {
      const r = await req("GET", `/l/${ledgerId}?tab=${tab}`);
      expect({ tab, status: r.status }).toEqual({ tab, status: 200 });
    }
    expect((await req("GET", `/l/${ledgerId}/add`)).status).toBe(200);
  });

  test("the entry form adds, edits and deletes", async () => {
    const state = store.ledgers.get(ledgerId)!;
    const [s, a, c] = state.members.map((m) => m.id);
    const add = await req("POST", `/l/${ledgerId}/save`, {
      event_id: crypto.randomUUID(),
      kind: "expense",
      title: "Fondue",
      amount: "90,00",
      currency: "EUR",
      date: "2026-11-20",
      payer: s,
      split_mode: "shares",
      [`in_${s}`]: "1",
      [`in_${a}`]: "1",
      [`in_${c}`]: "1",
      [`share_${s}`]: "1",
      [`share_${a}`]: "1",
      [`share_${c}`]: "1",
      category: "__new",
      cat_name: "Ski pass",
      cat_emoji: "⛷️",
      repeat: "",
    });
    expect(add.status).toBe(303);
    expect(add.location).toBe(`/l/${ledgerId}`);
    const e = [...state.entries.values()][0];
    expect(current(e).amount).toBe(9000);
    expect(state.categories[0].name).toBe("Ski pass");
    expect(balances(state).get(s)).toBe(6000);

    expect((await req("GET", `/l/${ledgerId}/e/${e.id}`)).text).toContain("Fondue");
    expect((await req("GET", `/l/${ledgerId}/e/${e.id}/edit`)).status).toBe(200);
    const edit = await req("POST", `/l/${ledgerId}/save`, {
      entry_id: e.id,
      kind: "expense",
      title: "Fondue",
      amount: "60",
      currency: "EUR",
      date: "2026-11-20",
      payer: s,
      split_mode: "equal",
      [`in_${s}`]: "1",
      [`in_${a}`]: "1",
    });
    expect(edit.location).toBe(`/l/${ledgerId}/e/${e.id}`);
    expect(e.versions.length).toBe(2);
    expect(balances(state).get(a)).toBe(-3000);

    // A bad form comes back with a message, not a crash.
    const bad = await req("POST", `/l/${ledgerId}/save`, { kind: "expense", title: "X", amount: "abc", currency: "EUR", date: "2026-11-20", payer: s });
    expect(bad.status).toBe(303);
    expect(bad.location).toContain("err=");

    // Settle up records a payment and zeroes the balance.
    const page = await req("GET", `/l/${ledgerId}?tab=balances`);
    expect(page.text).toContain("Anna");
    expect((await req("POST", `/l/${ledgerId}/settle`, { from: a, to: s, amount: "3000" })).status).toBe(303);
    expect(balances(state).get(a)).toBe(0);

    expect((await req("POST", `/l/${ledgerId}/e/${e.id}/void`)).status).toBe(303);
    expect(e.voided).toBe(true);
  });

  test("a repeating entry counts as its rule's first occurrence", async () => {
    const state = store.ledgers.get(ledgerId)!;
    const [s, a] = state.members.map((m) => m.id);
    const before = state.entries.size;
    await req("POST", `/l/${ledgerId}/save`, {
      kind: "expense",
      title: "Rent",
      amount: "1000",
      currency: "EUR",
      date: new Date().toISOString().slice(0, 10),
      payer: s,
      split_mode: "equal",
      [`in_${s}`]: "1",
      [`in_${a}`]: "1",
      repeat: "month",
      repeat_interval: "1",
      repeat_mode: "auto",
    });
    expect(state.entries.size).toBe(before + 1);
    const { runAutoRules } = await import("../src/jobs");
    expect(runAutoRules(store)).toBe(0);
  });

  test("profile, password and admin", async () => {
    expect((await req("POST", "/me", { name: "Stan", iban: "NL91 ABNA 0417 1643 00", locale: "nl" })).location).toContain("ok=");
    expect(store.user(stan.id)!.iban).toBe("NL91ABNA0417164300");
    expect((await req("POST", "/me", { name: "Stan", iban: "NL00 FAKE", locale: "" })).location).toContain("err=");
    expect((await req("POST", "/me/password", { new: "a-good-password" })).location).toContain("ok=");
    expect(await store.checkPassword(stan.id, "a-good-password")).toBe(true);
    expect((await req("POST", "/me/password", { current: "wrong", new: "another-one-1" })).location).toContain("err=");

    const made = await req("POST", "/admin/users", { name: "Dana", email: "dana@example.org" });
    expect(made.location).toContain("/admin?link=");
    const dana = store.userByEmail("dana@example.org")!;
    const reset = await req("POST", `/admin/users/${dana.id}`, { action: "reset" });
    expect(reset.location).toContain("kind=reset");
    const resetToken = decodeURIComponent(reset.location!).match(/\/reset\/([^&#]+)/)![1];
    const saved = cookie;
    cookie = "";
    expect((await req("GET", `/reset/${resetToken}`)).text).toContain("Dana");
    expect((await req("POST", `/reset/${resetToken}`, { password: "danas-own-pass" })).location).toContain("/me");
    expect(await store.checkPassword(dana.id, "danas-own-pass")).toBe(true);
    cookie = saved;
  });

  test("email and password sign-in", async () => {
    cookie = "";
    expect((await req("POST", "/login", { email: "stan@example.org", password: "nope-nope" })).location).toContain("err=");
    expect((await req("POST", "/login", { email: "STAN@example.org", password: "a-good-password" })).location).toBe("/");
    expect((await req("GET", "/")).status).toBe(200);
  });
});

describe("accent colour per device", () => {
  const token = () => decodeURIComponent(cookie.split("=")[1]);

  test("the devices table keeps an accent per device", () => {
    const u = store.createUser("Eve", false);
    const a = store.redeemInvite(store.createInvite(u.id, "pair"), "Phone")!;
    const b = store.redeemInvite(store.createInvite(u.id, "pair"), "Laptop")!;
    expect(store.auth(a.token)!.device.accent).toBeNull();
    store.setAccent(a.device, "d81b60");
    expect(store.auth(a.token)!.device.accent).toBe("d81b60");
    expect(store.auth(b.token)!.device.accent).toBeNull();
    expect(store.devices(u.id).find((d) => d.id === a.device)!.accent).toBe("d81b60");
    store.setAccent(a.device, null);
    expect(store.auth(a.token)!.device.accent).toBeNull();
    // Opening the database again runs the migrations again without trouble.
    expect(new Store(dir).auth(b.token)!.device.id).toBe(b.device);
  });

  test("normAccent accepts six hex digits only", () => {
    expect(normAccent("#D81B60")).toBe("d81b60");
    expect(normAccent("d81b60")).toBe("d81b60");
    for (const bad of ["", "#d81b6", "#d81b600", "zzzzzz", "#d81b6g", null, undefined]) expect(normAccent(bad)).toBeNull();
  });

  test("tokens.css is the default theme from theme.ts", async () => {
    const css = await Bun.file(join(import.meta.dir, "..", "static", "tokens.css")).text();
    expect(css).toBe(themeCss(SEED, "Generated by tools/gen-tokens.ts from seed " + SEED + ". Do not edit by hand."));
  });

  test("GET /theme/<hex>.css serves a cacheable palette, and nothing else", async () => {
    const res = await app.fetch(new Request("https://split.test/theme/d81b60.css"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/css");
    expect(res.headers.get("cache-control")).toContain("immutable");
    const css = await res.text();
    expect(css).toContain("--md-primary:");
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).not.toBe(await Bun.file(join(import.meta.dir, "..", "static", "tokens.css")).text());
    for (const bad of ["D81B60.css", "d81b6.css", "d81b600.css", "zzzzzz.css", "d81b60.js", "d81b60.css.map", "..%2Fapp.css"]) {
      const r = await app.fetch(new Request(`https://split.test/theme/${bad}`));
      expect({ bad, status: r.status }).toEqual({ bad, status: 404 });
    }
  });

  test("Me saves, links and resets the accent for this device only", async () => {
    const me = () => store.auth(token())!.device;
    const page = await req("GET", "/me");
    expect(page.text).toContain('name="accent"');
    expect(page.text).toContain('type="color"');
    expect(page.text).not.toContain("/theme/");

    // A preset.
    expect((await req("POST", "/me/accent", { accent: "1e88e5", custom: "#1e7a5f", custom_was: "#1e7a5f" })).location).toContain("ok=");
    expect(me().accent).toBe("1e88e5");
    const home = await req("GET", "/");
    expect(home.text).toMatch(/href="\/static\/tokens\.css\?v=[0-9a-f]{10}" id="tokens-css"\/?><link rel="stylesheet" href="\/theme\/1e88e5\.css"/);
    // Stylesheets carry a content version, so a deploy never meets an old cached copy.
    expect(home.text).toMatch(/href="\/static\/app\.css\?v=[0-9a-f]{10}"/);
    expect(home.text).toContain('name="theme-color"');
    expect(home.text).not.toContain("style=");

    // Any colour, chosen with the custom radio button.
    await req("POST", "/me/accent", { accent: "custom", custom: "#336699", custom_was: "#1e88e5" });
    expect(me().accent).toBe("336699");
    // Without script the radio stays on a preset, but a moved picker still counts.
    await req("POST", "/me/accent", { accent: "1e88e5", custom: "#abcdef", custom_was: "#336699" });
    expect(me().accent).toBe("abcdef");

    // Bad input changes nothing.
    expect((await req("POST", "/me/accent", { accent: "custom", custom: "red", custom_was: "#000000" })).location).toContain("err=");
    expect((await req("POST", "/me/accent", { accent: "<script>", custom: "#abcdef", custom_was: "#abcdef" })).location).toContain("err=");
    expect(me().accent).toBe("abcdef");

    // The default swatch and the reset button both go back to the default theme.
    await req("POST", "/me/accent", { accent: "", custom: "#abcdef", custom_was: "#abcdef" });
    expect(me().accent).toBeNull();
    await req("POST", "/me/accent", { accent: "custom", custom: "#123456", custom_was: "#000000" });
    await req("POST", "/me/accent", { reset: "1", accent: "custom", custom: "#123456", custom_was: "#123456" });
    expect(me().accent).toBeNull();
    expect((await req("GET", "/me")).text).not.toContain("/theme/");
  });
});

describe("website details", () => {
  test("home has one way to make a ledger: the FAB, not a nav item", async () => {
    const home = await req("GET", "/");
    expect(home.text).toContain('class="fab" href="/new"');
    expect(home.text).not.toMatch(/class="nav-item[^"]*" href="\/new"|href="\/new" class="nav-item/);
  });

  test("full-screen forms hide the navigation bar", async () => {
    const id = [...store.ledgers.keys()][0];
    for (const p of ["/new", `/l/${id}/add`]) expect((await req("GET", p)).text).not.toContain('class="nav"');
  });

  test("layout keys off the nav and FAB elements, since hx-boost keeps the first page's body classes", async () => {
    expect((await req("GET", "/")).text).toMatch(/<body hx-boost="true" data-signed-in="1">/);
    const css = readFileSync(join(import.meta.dir, "..", "static", "app.css"), "utf8");
    expect(css).not.toMatch(/body\.[a-z]/);
    expect(css).toContain("body:has(> .nav) .fab {");
    expect(css).not.toMatch(/:has\(> \.(nav|fab)\)[.#]/);
  });

  test("an account without email sees only the explanation, not a password form", async () => {
    const u = store.createUser("Frank", false);
    const saved = cookie;
    cookie = "";
    await req("POST", `/invite/${store.createInvite(u.id, "pair")}`);
    const page = await req("GET", "/me");
    expect(page.text).toContain("has no email yet");
    expect(page.text).not.toContain('name="new"');
    cookie = saved;
  });

  test("entries and settle cards say you, not your own name", async () => {
    const stan = store.userByEmail("stan@example.org")!;
    store.updateUser(stan.id, { locale: null });
    const id = [...store.ledgers.keys()][0];
    const state = store.ledgers.get(id)!;
    const [s, a] = state.members.map((m) => m.id);
    store.append(
      id,
      {
        id: crypto.randomUUID(),
        type: "entry.created",
        data: { id: crypto.randomUUID(), kind: "expense", title: "Pizza", date: "2026-11-21", currency: "EUR", amount: 2000, rate: null, payers: [{ member: s, amount: 2000 }], split: { mode: "equal", parts: [{ member: s, value: 1 }, { member: a, value: 1 }] }, category: "eating_out", note: null, photo: null },
      },
      stan.id,
    );
    const entries = await req("GET", `/l/${id}`);
    expect(entries.text).toContain("You paid");
    expect(entries.text).toContain("🍽️");
    const balances = await req("GET", `/l/${id}?tab=balances`);
    expect(balances.text).toContain("pays you");
    expect(balances.text).not.toContain(`pays ${stan.name}<`);
  });
});
