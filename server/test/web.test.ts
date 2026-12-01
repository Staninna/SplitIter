import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app";
import { balances, current } from "../src/domain";
import { wireLive } from "../src/http";
import { Store } from "../src/store";
import { normAccent, palette, roles, SEED, systemCss, themeCss } from "../src/theme";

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
  return { status: res.status, location: res.headers.get("location"), headers: res.headers, text: await res.text() };
};

describe("website", () => {
  const stan = store.createUser("Stan", true);
  const anna = store.createUser("Anna", false);
  const cleo = store.createUser("Cleo", false);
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
    // Stan has not joined yet, so he chooses how to sign in first.
    expect(r.location).toBe("/setup");
    expect(cookie).toStartWith("splititer=");
  });

  test("without a password every page goes to setup, until it is done", async () => {
    for (const p of ["/", "/me", "/admin", "/new", "/l/anything"]) expect({ p, to: (await req("GET", p)).location }).toEqual({ p, to: "/setup" });
    const page = await req("GET", "/setup");
    expect(page.status).toBe(200);
    // The admin's email shows, read-only; an alias and a password are asked for.
    expect(page.text).toContain('value="stan@example.org" readonly');
    expect(page.text).toContain('name="alias"');
    expect(page.text).toContain('name="password"');
    expect(page.text).toContain('data-signed-in="0"');
    // A refused setup keeps what was typed, with the reason under its field.
    const badAlias = await req("POST", "/setup", { alias: "x", password: "first-password" });
    expect(badAlias.location).toBeNull();
    expect(badAlias.text).toContain('value="x"');
    expect(badAlias.text).toContain("A username has 3 to 32");
    const short = await req("POST", "/setup", { alias: "stan", password: "short" });
    expect(short.text).toContain('value="stan"');
    expect(short.text).toContain('class="field with-icon long-label invalid"');
    expect(store.user(stan.id)).toMatchObject({ alias: null, has_password: false });
    expect((await req("POST", "/setup", { alias: "Stan", password: "first-password" })).location).toBe("/?welcome=1");
    expect(store.user(stan.id)).toMatchObject({ alias: "stan", has_password: true });
    expect((await req("GET", "/setup")).location).toBe("/");
  });

  test("the first home page is the tour, until Skip or Get started; the profile's replay changes nothing", async () => {
    // Home, and only home, sends a new account to the tour.
    expect((await req("GET", "/")).location).toBe("/tour");
    expect((await req("GET", "/me")).status).toBe(200);
    const first = await req("GET", "/tour");
    expect(first.text).toContain("Start a group");
    expect(first.text).toContain('id="tour-skip"');
    expect(first.text).toContain('href="/tour?step=2"');
    const last = (await req("GET", "/tour?step=4")).text;
    expect(last).toContain("Get started");
    expect(last).not.toContain('id="tour-skip"');
    // The profile's replay goes back to the profile and leaves the flag as it is.
    expect((await req("GET", "/me")).text).toContain('href="/tour?from=me"');
    expect((await req("GET", "/tour?from=me&step=3")).text).toContain('href="/tour?step=4&amp;from=me"');
    expect((await req("POST", "/tour", { from: "me" })).location).toBe("/me");
    expect(store.user(stan.id)!.tour_seen).toBe(false);
    // Skip sees it for good, on every device, and leads home.
    expect((await req("POST", "/tour")).location).toBe("/");
    expect(store.user(stan.id)!.tour_seen).toBe(true);
    expect((await req("GET", "/")).status).toBe(200);
  });

  let ledgerId = "";

  test("signed in, a page that isn't there says so with the way back; files and the API keep a plain 404", async () => {
    const get = (path: string, accept: string) => app.fetch(new Request("https://split.test" + path, { headers: { accept, cookie } }));
    const page = await get("/no-such-page", "text/html,application/xhtml+xml");
    expect(page.status).toBe(404);
    const html = await page.text();
    expect(html).toContain("<title>Not found · SplitIter</title>");
    expect(html).toContain("This page isn&#39;t here.");
    expect(html).toContain('href="/"');
    expect(html).toContain("Back to your groups");
    for (const path of ["/api/no-such-thing", "/static/no-such-file.css"]) {
      const r = await get(path, path.startsWith("/api") ? "application/json" : "text/css");
      expect({ path, status: r.status, text: await r.text() }).toEqual({ path, status: 404, text: "404 Not Found" });
    }
  });

  test("every page renders", async () => {
    for (const p of ["/", "/new", "/new?kind=direct", "/me", "/admin"]) {
      const r = await req("GET", p);
      expect({ p, status: r.status }).toEqual({ p, status: 200 });
    }
    const made = await req("POST", "/new", { kind: "group", name: "Ski", currency: "EUR", users: [anna.id, cleo.id] });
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
    // A new category comes from the form's dialog, as in the app: added right away, then back.
    const cat = await req("POST", `/l/${ledgerId}/categories`, { name: "Ski pass", emoji: "⛷️", back: `/l/${ledgerId}/add` });
    expect(cat.location).toBe(`/l/${ledgerId}/add`);
    expect(state.categories[0].name).toBe("Ski pass");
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
      category: state.categories[0].id,
    });
    expect(add.status).toBe(303);
    expect(add.location).toBe(`/l/${ledgerId}`);
    const e = [...state.entries.values()][0];
    expect(current(e).amount).toBe(9000);
    expect(current(e).category).toBe(state.categories[0].id);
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

    // Two payers picked, as the app's avatar toggles do: each says how much.
    const two = await req("POST", `/l/${ledgerId}/save`, {
      kind: "expense",
      title: "Cabin",
      amount: "100",
      currency: "EUR",
      date: "2026-11-21",
      payer: [s, a],
      [`pay_${s}`]: "50",
      [`pay_${a}`]: "50",
      split_mode: "equal",
      [`in_${s}`]: "1",
      [`in_${a}`]: "1",
    });
    expect(two.location).toBe(`/l/${ledgerId}`);
    const cabin = [...state.entries.values()].find((x) => current(x).title === "Cabin")!;
    expect(current(cabin).payers).toEqual([
      { member: s, amount: 5000 },
      { member: a, amount: 5000 },
    ]);

    // A bad form comes back with a message and what was typed, not a crash, and htmx keeps the
    // form's address.
    const bad = await req("POST", `/l/${ledgerId}/save`, { kind: "expense", title: "X", amount: "abc", currency: "EUR", date: "2026-11-20", payer: s });
    expect(bad.status).toBe(200);
    expect(bad.headers.get("hx-push-url")).toBe("false");
    expect(bad.text).toContain("Type an amount above zero, like 12.50");
    expect(bad.text).toContain('value="abc"');

    // Settle up records a payment and zeroes the balance.
    const page = await req("GET", `/l/${ledgerId}?tab=balances`);
    expect(page.text).toContain("Anna");
    expect((await req("POST", `/l/${ledgerId}/settle`, { from: a, to: s, amount: "3000" })).status).toBe(303);
    expect(balances(state).get(a)).toBe(0);

    expect((await req("POST", `/l/${ledgerId}/e/${e.id}/void`)).status).toBe(303);
    expect(e.voided).toBe(true);
  });

  test("an (i) opens its hint at dialog=hint on its own page, and OK closes it", async () => {
    const balances = (await req("GET", `/l/${ledgerId}?tab=balances`)).text;
    expect(balances).toContain(`href="/l/${ledgerId}?tab=balances&amp;dialog=hint&amp;h=balances"`);
    const open = (await req("GET", `/l/${ledgerId}?tab=balances&dialog=hint&h=balances`)).text;
    expect(open).toContain("What the balances mean");
    expect(open).toContain("A balance is what someone paid minus their part of the costs");
    expect(open).toMatch(new RegExp(`class="btn filled hint-ok" href="/l/${ledgerId}\\?tab=balances"`));
    // The entry form has its own, over the form; a key that isn't a hint opens nothing.
    expect((await req("GET", `/l/${ledgerId}/add?dialog=hint&h=split`)).text).toContain("How to split");
    expect((await req("GET", `/l/${ledgerId}?dialog=hint&h=nope`)).text).not.toContain("hint-dialog");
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

  test("a category of the ledger's own opens to change or remove", async () => {
    const state = store.ledgers.get(ledgerId)!;
    const cat = state.categories[0];
    const sheet = (await req("GET", `/l/${ledgerId}?dialog=categories`)).text;
    expect(sheet).toContain(`href="/l/${ledgerId}?dialog=category-edit&amp;cat=${cat.id}"`);
    // Built-in ones don't open.
    expect(sheet).not.toContain("cat=groceries");
    const dialog = (await req("GET", `/l/${ledgerId}?dialog=category-edit&cat=${cat.id}`)).text;
    expect(dialog).toContain(`value="${cat.name}"`);
    const back = `/l/${ledgerId}?dialog=categories`;
    // A refused one stays in its dialog with what was typed.
    const blank = await req("POST", `/l/${ledgerId}/categories/${cat.id}`, { name: " ", emoji: "🎿", back, here: `/l/${ledgerId}?dialog=category-edit&cat=${cat.id}` });
    expect(blank.location).toBeNull();
    expect(blank.text).toContain('value="🎿"');
    const saved = await req("POST", `/l/${ledgerId}/categories/${cat.id}`, { name: "Lift pass", emoji: "🎿", back, here: back });
    expect(saved.location).toBe(back);
    expect(state.categories[0]).toMatchObject({ name: "Lift pass", emoji: "🎿", removed: false });
    const [s0] = state.members.map((m) => m.id);
    const entryId = crypto.randomUUID();
    store.append(
      ledgerId,
      {
        id: crypto.randomUUID(),
        type: "entry.created",
        data: { id: entryId, kind: "expense", title: "Lift", date: "2026-11-21", currency: "EUR", amount: 300, rate: null, payers: [{ member: s0, amount: 300 }], split: { mode: "equal", parts: [{ member: s0, value: 1 }] }, category: cat.id, note: null, photo: null },
      },
      state.members[0].user!,
    );
    const removed = await req("POST", `/l/${ledgerId}/categories/${cat.id}`, { action: "remove", back, here: back });
    expect(removed.location).toBe(back);
    expect(state.categories[0].removed).toBe(true);
    expect((await req("GET", back)).text).not.toContain("Lift pass");
    // It is gone from a new entry's picker, and stays on the entry that has it.
    expect((await req("GET", `/l/${ledgerId}/add`)).text).not.toContain("Lift pass");
    expect((await req("GET", `/l/${ledgerId}/e/${entryId}/edit`)).text).toContain("Lift pass");
  });

  test("deleting a ledger takes everyone, then it is gone from the website", async () => {
    const state = store.ledgers.get(ledgerId)!;
    const [, a, c] = state.members.map((m) => m.user!);
    const ask = (await req("GET", `/l/${ledgerId}?dialog=delete`)).text;
    // Open balances show as a warning.
    expect(ask).toContain("Not everyone is even yet:");
    expect((await req("POST", `/l/${ledgerId}/delete`, { action: "ask", back: `/l/${ledgerId}` })).location).toBe(`/l/${ledgerId}`);
    const r = state.deleteRequest!;
    let page = (await req("GET", `/l/${ledgerId}?tab=stats`)).text;
    expect(page).toContain("You asked to delete this group");
    expect(page).toContain("1 of 3 said yes. Waiting for Anna and Cleo.");
    expect(page).toContain('data-delete="cancel"');
    // The menu offers no second request.
    expect((await req("GET", `/l/${ledgerId}?dialog=menu`)).text).not.toContain("dialog=delete");
    store.append(ledgerId, { id: crypto.randomUUID(), type: "ledger.delete_confirmed", data: { id: r.id } }, a);
    page = (await req("GET", `/l/${ledgerId}`)).text;
    expect(page).toContain("2 of 3 said yes. Waiting for Cleo.");
    store.append(ledgerId, { id: crypto.randomUUID(), type: "ledger.delete_confirmed", data: { id: r.id } }, c);
    expect(state.deleted).toBe(true);
    expect((await req("GET", `/l/${ledgerId}`)).status).toBe(404);
    expect((await req("GET", "/")).text).not.toContain(`/l/${ledgerId}"`);
    store.restoreLedger(ledgerId);
    expect((await req("GET", `/l/${ledgerId}`)).status).toBe(200);
  });

  test("the last agreement leads home", async () => {
    const made = await req("POST", "/new", { kind: "group", name: "Short", currency: "EUR", users: [] });
    const id = made.location!.split("/").pop()!;
    const s = store.ledgers.get(id)!;
    const anna = store.users().find((u) => u.name === "Anna")!;
    // Anna asks; Stan, the last one to answer, agrees in the browser.
    store.append(id, { id: crypto.randomUUID(), type: "member.added", data: { id: "anna", name: "Anna", user: anna.id } }, s.members[0].user!);
    store.append(id, { id: crypto.randomUUID(), type: "ledger.delete_requested", data: { id: "req" } }, anna.id);
    const page = (await req("GET", `/l/${id}`)).text;
    expect(page).toContain("Anna wants to delete this group");
    expect(page).toContain(`href="/l/${id}?dialog=delete-agree"`);
    expect((await req("GET", `/l/${id}?dialog=delete-agree`)).text).toContain("Delete this group for everyone?");
    const agreed = await req("POST", `/l/${id}/delete`, { action: "agree", request: "req", back: `/l/${id}` });
    expect(agreed.location).toBe(`/?ok=${encodeURIComponent("Deleted. Everyone said yes.").replace(/%20/g, "+")}`);
    expect(s.deleted).toBe(true);
  });

  test("devices get a name of your choosing", async () => {
    const me = (await req("GET", "/me")).text;
    const id = me.match(/dialog=device&amp;d=([0-9a-f-]+)/)![1];
    expect((await req("GET", `/me?dialog=device&d=${id}`)).text).toContain("Rename device");
    const bad = await req("POST", `/me/devices/${id}/rename`, { name: "" });
    expect(bad.location).toBeNull();
    expect(bad.text).toContain("A name needs 1 to 80 characters.");
    expect((await req("POST", `/me/devices/${id}/rename`, { name: "Kitchen laptop" })).status).toBe(303);
    expect((await req("GET", "/me")).text).toContain("Kitchen laptop");
  });

  test("profile, password and admin", async () => {
    expect((await req("POST", "/me", { name: "Stan", iban: "NL91 ABNA 0417 1643 00" })).location).toContain("ok=");
    expect(store.user(stan.id)!.iban).toBe("NL91ABNA0417164300");
    // The name and IBAN dialogs post one field each; a refused one comes back in its dialog.
    const badIban = await req("POST", "/me", { iban: "NL00 FAKE" });
    expect(badIban.text).toContain("That IBAN is not valid.");
    expect(badIban.text).toContain('value="NL00 FAKE"');
    expect(store.user(stan.id)!.iban).toBe("NL91ABNA0417164300");
    expect((await req("POST", "/me", { name: "Stanley" })).location).toContain("ok=");
    expect(store.user(stan.id)!.name).toBe("Stanley");
    expect(store.user(stan.id)!.iban).toBe("NL91ABNA0417164300");
    expect((await req("POST", "/me", { name: "Stan" })).location).toContain("ok=");
    // The language is a form of its own, so a half-typed name can't hold it back.
    expect((await req("POST", "/me/language", { locale: "nl" })).location).toContain("ok=");
    expect(store.user(stan.id)!.locale).toBe("nl");
    expect((await req("POST", "/me/language", { locale: "" })).location).toContain("ok=");
    expect(store.user(stan.id)!.locale).toBeNull();
    expect((await req("POST", "/me/password", { current: "first-password", new: "a-good-password" })).location).toContain("ok=");
    expect(await store.checkPassword(stan.id, "a-good-password")).toBe(true);
    expect((await req("POST", "/me/password", { current: "wrong", new: "another-one-1" })).location).toContain("err=");

    const made = await req("POST", "/admin/users", { name: "Dana", email: "dana@example.org" });
    const dana = store.userByEmail("dana@example.org")!;
    // The new account's page opens with its invite, ready to send.
    expect(made.location).toBe(`/admin/u/${dana.id}?dialog=invite`);
    const invite = await req("GET", made.location!);
    expect(invite.text).toContain(`/invite/${store.pendingInvite(dana.id)!.token}`);
    expect(invite.text).toContain("Invite for Dana");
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
    // A wrong password keeps the email or username that was typed.
    const wrong = await req("POST", "/login", { email: "stan@example.org", password: "nope-nope" });
    expect(wrong.location).toBeNull();
    expect(wrong.text).toContain('value="stan@example.org"');
    expect(wrong.text).toContain("Wrong email, username or password.");
    // A pairing link pasted on the sign-in page goes on to that link's page.
    expect((await req("GET", "/pair?link=" + encodeURIComponent("https://split.test/invite/abc_123"))).location).toBe("/invite/abc_123");
    expect((await req("GET", "/pair?link=nonsense")).location).toContain("err=");
    expect((await req("POST", "/login", { email: "STAN@example.org", password: "a-good-password" })).location).toBe("/");
    expect((await req("GET", "/")).status).toBe(200);
    // One field takes an email or an alias.
    cookie = "";
    expect((await req("GET", "/login")).text).toContain('name="login"');
    const wrongAlias = await req("POST", "/login", { login: "stan", password: "wrong-password" });
    expect(wrongAlias.text).toContain('value="stan"');
    expect(wrongAlias.text).not.toContain('value="wrong-password"');
    expect((await req("POST", "/login", { login: "Stan", password: "a-good-password" })).location).toBe("/");
    // The username dialog posts its one field; a refused one comes back in its dialog.
    expect((await req("POST", "/me", { alias: "stan.k" })).location).toContain("ok=");
    expect(store.user(stan.id)!.alias).toBe("stan.k");
    const badAlias = await req("POST", "/me", { alias: "no way" });
    expect(badAlias.location).toBeNull();
    expect(badAlias.text).toContain('value="no way"');
    expect(store.user(stan.id)!.alias).toBe("stan.k");
    expect((await req("GET", "/me")).text).toContain("stan.k");
    expect((await req("GET", "/me?dialog=alias")).text).toContain('value="stan.k"');
  });
});

describe("one colour for the account", () => {
  const token = () => decodeURIComponent(cookie.split("=")[1]);
  const userId = () => store.auth(token())!.user.id;
  // An earlier test switched the admin to Dutch.
  beforeAll(() => store.updateUser(userId(), { locale: "en" }));

  test("the colour belongs to the account, so every device of it shares one", () => {
    const u = store.createUser("Eve", false);
    store.redeemInvite(store.createInvite(u.id, "pair"), "Phone")!;
    store.redeemInvite(store.createInvite(u.id, "pair"), "Laptop")!;
    expect(store.colour(u.id)).toEqual({ mode: "default" });
    store.setSeed(u.id, "d81b60");
    expect(store.colour(u.id)).toEqual({ mode: "seed", accent: "d81b60" });
    store.setSeed(u.id, null);
    expect(store.colour(u.id)).toEqual({ mode: "default" });
    // Opening the database again runs the migrations again without trouble.
    expect(new Store(dir).colour(u.id)).toEqual({ mode: "default" });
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

  test("Me saves, links and resets the account's accent", async () => {
    const me = () => {
      const c = store.colour(userId());
      return { accent: c.mode === "seed" ? c.accent : null };
    };
    const page = await req("GET", "/me");
    expect(page.text).toContain("Your colour, on the website and on all your phones.");
    expect(page.text).toContain('name="accent"');
    // Any colour is the app's dialog, with its own address.
    expect((await req("GET", "/me?dialog=colour")).text).toContain('name="custom"');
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
    const red = await req("POST", "/me/accent", { accent: "custom", custom: "red" });
    expect(red.location).toBeNull();
    expect(red.text).toContain('class="field round hex-field invalid"');
    expect(red.text).toContain('value="red"');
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

  test("system colours a phone sent: Me names the phone, every page links a hashed sheet of them", async () => {
    const uid = userId();
    const phone = store.redeemInvite(store.createInvite(uid, "pair"), "Pixel 9")!;
    const light = { ...Object.fromEntries(Object.keys(roles).map((k) => [k, "#223344"])), primary: "#3a5f8c", surface: "#f7f9ff" };
    const dark = { ...Object.fromEntries(Object.keys(roles).map((k) => [k, "#ccddee"])), primary: "#a8c8ff", surface: "#101418" };
    store.setSystemColours(uid, light, dark, phone.device);
    const sheet = async (withCookie = true) =>
      app.fetch(new Request("https://split.test/theme/system.css", { headers: withCookie ? { cookie } : {} }));

    const page = await req("GET", "/me");
    expect(page.text).toContain('id="system-colours"');
    expect(page.text).toContain("The colours of the wallpaper on Pixel 9.");
    // The phone colours' swatch is the current one, on their own primary.
    expect(page.text).toMatch(/<label class="swatch system sh-cookie9sided" title="Phone colours" style="--sw:#3a5f8c;[^"]*"><input type="radio" name="accent" value="system" checked=""/);

    const home = await req("GET", "/");
    const href = home.text.match(/href="(\/theme\/system\.css\?v=([0-9a-f]{12}))"/);
    expect(href).not.toBeNull();
    expect(home.text).toContain('content="#f7f9ff"');
    expect(home.text).toContain('content="#101418"');
    const res = await sheet();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/css");
    expect(res.headers.get("cache-control")).toContain("private");
    const css = await res.text();
    expect(css).toBe(systemCss(light, dark));
    expect(css).toContain("--md-primary: #3a5f8c;");
    expect(css).toContain("--md-primary: #a8c8ff;");
    // Money stays the default green.
    expect(css).toContain(`--md-positive: ${palette(SEED, false).positive};`);
    expect((await sheet(false)).status).toBe(404);

    // New wallpaper colours, new URL.
    store.setSystemColours(uid, { ...light, primary: "#5a3f8c" }, dark, phone.device);
    const next = (await req("GET", "/")).text.match(/\/theme\/system\.css\?v=([0-9a-f]{12})/)![1];
    expect(next).not.toBe(href![2]);

    // Saving the form without a pick keeps them; a preset switches away and back again.
    await req("POST", "/me/accent", { custom: "#1e7a5f", custom_was: "#1e7a5f" });
    expect(store.colour(uid).mode).toBe("system");
    await req("POST", "/me/accent", { accent: "00838f", custom: "#1e7a5f", custom_was: "#1e7a5f" });
    expect(store.colour(uid)).toEqual({ mode: "seed", accent: "00838f" });
    expect((await req("GET", "/")).text).toContain('href="/theme/00838f.css"');
    expect((await sheet()).status).toBe(404);
    const away = (await req("GET", "/me")).text;
    expect(away).toContain("The colours of the wallpaper on Pixel 9.");
    expect(away).toMatch(/<input type="radio" name="accent" value="system" aria-label/);
    await req("POST", "/me/accent", { accent: "system", custom: "#1e7a5f", custom_was: "#1e7a5f" });
    expect(store.colour(uid).mode).toBe("system");
    expect((await req("GET", "/")).text).toMatch(/\/theme\/system\.css\?v=/);
    await req("POST", "/me/accent", { reset: "1" });
    expect(store.colour(uid).mode).toBe("default");
  });

  test("without phone colours the swatch can't be picked, and says why", async () => {
    const other = store.createUser("Nora", false);
    expect(store.phoneColours(other.id)).toBeNull();
    const uid = userId();
    // The signed-in account has phone colours from the test above; a fresh one has none.
    expect(store.phoneColours(uid)).not.toBeNull();
    store.db.query("UPDATE users SET system_colours = NULL, system_device = NULL WHERE id = ?").run(uid);
    const page = (await req("GET", "/me")).text;
    expect(page).toContain('class="swatch system sh-cookie9sided none"');
    expect(page).toMatch(/value="system" disabled=""/);
    expect(page).toContain("No phone has sent its colours yet.");
    const refused = await req("POST", "/me/accent", { accent: "system" });
    expect(refused.location).toContain("err=");
    expect(store.colour(uid).mode).toBe("default");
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

  test("layout keys off the FAB element, since hx-boost keeps the first page's body classes", async () => {
    expect((await req("GET", "/")).text).toMatch(/<body hx-boost="true" data-signed-in="1">/);
    const css = readFileSync(join(import.meta.dir, "..", "static", "app.css"), "utf8");
    expect(css).not.toMatch(/body\.[a-z]/);
    expect(css).toContain("body:has(> .fab) .shell {");
    expect(css).not.toMatch(/:has\(> \.(nav|fab)\)[.#]/);
  });

  test("setup without an email asks for one or an alias, and signing out leaves", async () => {
    const u = store.createUser("Frank", false);
    const saved = cookie;
    cookie = "";
    await req("POST", `/invite/${store.createInvite(u.id, "pair")}`);
    const page = await req("GET", "/setup");
    expect(page.text).toContain('name="email"');
    expect(page.text).toContain("Finish setting up");
    expect((await req("POST", "/setup", { email: "", alias: "", password: "franks-password" })).text).toContain("Fill in an email or a username.");
    expect((await req("POST", "/logout")).location).toBe("/login");
    expect((await req("GET", "/")).location).toBe("/login");
    cookie = saved;
  });

  test("entries and settle cards name everyone, you too, as the app does", async () => {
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
    expect(entries.text).toContain(`${stan.name} paid<`);
    expect(entries.text).not.toContain("You paid");
    expect(entries.text).toContain("🍽️");
    const balances = await req("GET", `/l/${id}?tab=balances`);
    expect(balances.text).toContain(`pays ${stan.name}<`);
    expect(balances.text).not.toContain("pays you");
  });
});

describe("groups on the website", () => {
  /** Signs account `userId` in on a fresh session, runs `fn`, then goes back to the admin's session. */
  const as = async (userId: string, fn: () => Promise<void>) => {
    const saved = cookie;
    cookie = "";
    if (!store.user(userId)!.has_password) await store.setPassword(userId, "test-password");
    // They have been around: the first-run tour is behind them.
    store.setTourSeen(userId, true);
    await req("POST", `/invite/${store.createInvite(userId, "pair")}`);
    try {
      await fn();
    } finally {
      cookie = saved;
    }
  };
  const groupId = (name: string) => store.groups().find((g) => g.name === name)!.id;

  test("the admin page makes a group, puts people in, and shows each person's groups as chips", async () => {
    const olga = store.createUser("Olga", false);
    const piet = store.createUser("Piet", false);
    const page = await req("GET", "/admin");
    expect(page.text).toContain("Put friends in a circle");
    expect((await req("GET", `/admin/u/${olga.id}`)).text).toContain("In no circle");

    // A refused name comes back in its dialog.
    const empty = await req("POST", "/admin/groups", { name: " " });
    expect(empty.location).toBeNull();
    expect(empty.text).toContain('class="dialog-layer"');
    await req("POST", "/admin/groups", { name: "Neighbours" });
    const g = groupId("Neighbours");
    await req("POST", `/admin/groups/${g}`, { action: "add", user: olga.id });
    await req("POST", "/admin/groups/join", { group: g, user: piet.id });
    expect(store.group(g)!.users.map((u) => u.name)).toEqual(["Olga", "Piet"]);

    expect((await req("GET", "/admin")).text).toContain(`href="/admin/g/${g}"`);
    expect((await req("GET", `/admin/u/${olga.id}`)).text).toMatch(/class="chip input selected"[^>]*title="Take Olga out of Neighbours"/);
    await req("POST", `/admin/groups/${g}`, { action: "rename", name: "Street" });
    expect(store.group(g)!.name).toBe("Street");
    await req("POST", `/admin/groups/${g}`, { action: "remove", user: piet.id, back: "users" });
    expect(store.groupsOf(piet.id)).toEqual([]);
    expect(store.groupsOf(olga.id)).toEqual([{ id: g, name: "Street" }]);
    const gone = await req("POST", `/admin/groups/${g}`, { action: "delete" });
    expect(new URL(gone.location!, "https://x").searchParams.get("ok")).toContain("Deleted Street");
    expect(store.group(g)).toBeNull();
  });

  test("pickers show only people who share a group, and say why when nobody does", async () => {
    const quinn = store.createUser("Quinn", false);
    const rosa = store.createUser("Rosa", false);
    const sam = store.createUser("Sam", false);
    await as(quinn.id, async () => {
      for (const p of ["/new", "/new?kind=direct"]) {
        const r = await req("GET", p);
        expect(r.text).toContain("No one to add yet. Ask an admin to put you in a circle with your friends.");
        expect(r.text).not.toContain("Rosa");
      }
    });
    const g = store.createGroup("Quinn and Rosa");
    store.addToGroup(g.id, quinn.id);
    store.addToGroup(g.id, rosa.id);
    await as(quinn.id, async () => {
      const page = (await req("GET", "/new")).text;
      expect(page).toContain(`value="${rosa.id}"`);
      expect(page).not.toContain(`value="${sam.id}"`);
      expect(page).not.toContain("No one to add yet");
      // A forged form with Sam in it is refused by the server.
      const forged = await req("POST", "/new", { kind: "group", name: "Sneaky", currency: "EUR", users: [rosa.id, sam.id] });
      expect(forged.location).toBeNull();
      expect(forged.text).toContain('class="notice error"');
      expect(forged.text).toContain('value="Sneaky"');
      const made = await req("POST", "/new", { kind: "group", name: "Rent", currency: "EUR", users: [rosa.id] });
      const id = made.location!.split("/").pop()!;
      const more = (await req("GET", `/l/${id}?tab=members`)).text;
      expect(more).not.toContain(`value="${sam.id}"`);
      const add = await req("POST", `/l/${id}/members`, { user: sam.id });
      expect(add.location).toContain("err=");
      expect(store.ledgers.get(id)!.members.some((m) => m.user === sam.id)).toBe(false);
    });
  });

  test("admins rename accounts and sign out their devices", async () => {
    const tess = store.createUser("Tess", false);
    const d = store.redeemInvite(store.createInvite(tess.id, "pair"), "Tess's tablet")!;
    expect((await req("GET", `/admin/u/${tess.id}`)).text).toContain("Tess&#39;s tablet");
    await req("POST", `/admin/users/${tess.id}`, { action: "name", name: "Tessa" });
    expect(store.user(tess.id)!.name).toBe("Tessa");
    const blank = await req("POST", `/admin/users/${tess.id}`, { action: "name", name: " " });
    expect(blank.location).toBeNull();
    expect(blank.text).toContain('class="notice error"');
    expect(store.user(tess.id)!.name).toBe("Tessa");
    await req("POST", `/admin/users/${tess.id}`, { action: "alias", alias: "Tessa" });
    expect(store.user(tess.id)!.alias).toBe("tessa");
    const badAlias = await req("POST", `/admin/users/${tess.id}`, { action: "alias", alias: "a b" });
    expect(badAlias.location).toBeNull();
    expect(badAlias.text).toContain('value="a b"');
    expect(store.user(tess.id)!.alias).toBe("tessa");
    await req("POST", `/admin/users/${tess.id}`, { action: "alias", alias: "" });
    expect(store.user(tess.id)!.alias).toBeNull();
    // Once she has a password she signs in with an email or an alias, so one of them stays.
    await req("POST", `/admin/users/${tess.id}`, { action: "alias", alias: "tessa" });
    await store.setPassword(tess.id, "tessas-password");
    const keep = await req("POST", `/admin/users/${tess.id}`, { action: "alias", alias: "" });
    expect(keep.location).toBeNull();
    expect(keep.text).toContain("This person signs in with a password. Keep an email or a username for it.");
    expect(store.user(tess.id)!.alias).toBe("tessa");
    await req("POST", `/admin/users/${tess.id}`, { action: "email", email: "tess@example.org" });
    await req("POST", `/admin/users/${tess.id}`, { action: "alias", alias: "" });
    expect(store.user(tess.id)!.alias).toBeNull();
    const noEmail = await req("POST", `/admin/users/${tess.id}`, { action: "email", email: "" });
    expect(noEmail.text).toContain("Keep an email or a username for it.");
    expect(store.user(tess.id)!.email).toBe("tess@example.org");
    await req("POST", `/admin/devices/${d.device}/revoke`);
    expect(store.auth(d.token)).toBeNull();
  });

  test("repeating entries on their own: made, edited and listed like in the app", async () => {
    const id = [...store.ledgers.keys()][0];
    const state = store.ledgers.get(id)!;
    const [s, a] = state.members.map((m) => m.id);
    expect((await req("GET", `/l/${id}/rules/new`)).text).toContain("New repeating expense");
    const base = {
      kind: "expense",
      amount: "12,50",
      currency: "EUR",
      title: "Gym",
      date: "2026-12-01",
      payer: s,
      split_mode: "equal",
      [`in_${s}`]: "1",
      [`in_${a}`]: "1",
      repeat_interval: "1",
      repeat_mode: "confirm",
      repeat_end: "",
    };
    const noRepeat = await req("POST", `/l/${id}/rules/save`, { ...base, repeat: "" });
    expect(noRepeat.location).toBeNull();
    expect(noRepeat.text).toContain('class="notice error"');
    const before = store.ledgers.get(id)!.entries.size;
    expect((await req("POST", `/l/${id}/rules/save`, { ...base, repeat: "month" })).location).toBe(`/l/${id}?tab=recurring`);
    const rule = [...store.ledgers.get(id)!.rules.values()].find((r) => r.template.title === "Gym")!;
    expect(rule).toMatchObject({ mode: "confirm", every: "month", start: "2026-12-01" });
    // No entry is added for a rule on its own.
    expect(store.ledgers.get(id)!.entries.size).toBe(before);

    const edit = (await req("GET", `/l/${id}/rules/${rule.id}/edit`)).text;
    expect(edit).toContain("Edit repeating expense");
    expect(edit).toContain(`name="rule_id" value="${rule.id}"`);
    await req("POST", `/l/${id}/rules/save`, { ...base, rule_id: rule.id, title: "Gym card", repeat: "week", repeat_interval: "2" });
    expect(store.ledgers.get(id)!.rules.get(rule.id)).toMatchObject({ every: "week", interval: 2, template: { title: "Gym card" } });
    expect((await req("GET", `/l/${id}?tab=recurring`)).text).toContain(`/l/${id}/rules/${rule.id}/edit`);
  });

  test("stats have the app's quick ranges", async () => {
    const id = [...store.ledgers.keys()][0];
    const page = (await req("GET", `/l/${id}?tab=stats`)).text;
    expect(page).toContain("All time");
    expect(page).toContain("This month");
    expect(page).toMatch(/class="seg active" href="\/l\/[^"]+\?tab=stats" aria-current="page"><span>All time/);
    const year = new Date().toISOString().slice(0, 4);
    expect((await req("GET", `/l/${id}?tab=stats&from=${year}-01-01`)).text).toMatch(/class="seg active"[^>]*><span>This year/);
  });
});

describe("invites on the website", () => {
  const admin = store.createUser("Mira", true);
  const signedIn = (async () => {
    await store.setPassword(admin.id, "miras-password");
    store.setTourSeen(admin.id, true);
    const saved = cookie;
    cookie = "";
    await req("POST", `/invite/${store.createInvite(admin.id, "pair")}`);
    const mine = cookie;
    cookie = saved;
    return mine;
  })();
  const asMira = async <R>(fn: () => Promise<R>) => {
    const saved = cookie;
    cookie = await signedIn;
    try {
      return await fn();
    } finally {
      cookie = saved;
    }
  };
  const signedOut = async <R>(fn: () => Promise<R>) => {
    const saved = cookie;
    cookie = "";
    try {
      return await fn();
    } finally {
      cookie = saved;
    }
  };

  test("the join page says who invited you, and pairs only from its button", async () => {
    const roos = await asMira(async () => {
      await req("POST", "/admin/users", { name: "Roos" });
      return store.users().find((u) => u.name === "Roos")!;
    });
    const token = store.pendingInvite(roos.id)!.token;
    await signedOut(async () => {
      const page = await req("GET", `/invite/${token}`);
      expect(page.text).toContain("Mira invited you");
      expect(page.text).toContain("Hi Roos! SplitIter keeps track");
      expect(page.text).toContain('href="/android"');
      expect(page.text).toContain("Use it in this browser");
      expect(store.devices(roos.id)).toHaveLength(0);
      // The browser pairs and goes on to setup; the invite keeps working for the app.
      expect((await req("POST", `/invite/${token}`)).location).toBe("/setup");
      expect(store.inviteUser(token)!.id).toBe(roos.id);
    });
    // In Dutch, for someone whose browser asks for it.
    const nl = await app.fetch(new Request(`https://split.test/invite/${token}`, { headers: { "accept-language": "nl" } }));
    expect(await nl.text()).toContain("Mira nodigt je uit");
  });

  test("a device link says whose account it signs in to; a dead link says so", async () => {
    const token = store.createInvite(admin.id, "pair");
    await signedOut(async () => {
      expect((await req("GET", `/invite/${token}`)).text).toContain("Sign in as Mira");
      expect((await req("GET", "/invite/nope")).text).toContain('class="notice error"');
    });
  });

  test("Get the Android app leads to the newest release's APK", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ assets: [{ name: "SHA256SUMS", browser_download_url: "x" }, { name: "SplitIter-v0.5.0-app-release.apk", browser_download_url: "https://github.com/dl/app.apk" }] }))) as unknown as typeof fetch;
    try {
      expect((await signedOut(() => req("GET", "/android"))).location).toBe("https://github.com/dl/app.apk");
    } finally {
      globalThis.fetch = real;
    }
  });

  test("an invited person's page shows the same invite, sends it in either language, and cancels it", async () => {
    await asMira(async () => {
      await req("POST", "/admin/users", { name: "Sem" });
      const sem = store.users().find((u) => u.name === "Sem")!;
      const url = `https://split.test/invite/${store.pendingInvite(sem.id)!.token}`;
      // The list shows Sem as invited, before the people who joined.
      const list = (await req("GET", "/admin")).text;
      expect(list).toContain(`id="status-${sem.id}"`);
      expect(list.indexOf(`id="user-${sem.id}"`)).toBeLessThan(list.indexOf(`id="user-${admin.id}"`));
      const page = await req("GET", `/admin/u/${sem.id}`);
      expect(page.text).toContain("Sem hasn&#39;t joined yet");
      expect(page.text).toContain("by Mira");
      expect((await req("GET", `/admin/u/${sem.id}?dialog=invite`)).text).toContain(url);
      // The message follows the language picked, whatever the page's language.
      expect((await req("GET", `/admin/u/${sem.id}?dialog=send`)).text).toContain(`Hi Sem, Mira invited you to SplitIter to share expenses. Tap to join: ${url}`);
      expect((await req("GET", `/admin/u/${sem.id}?dialog=send&lang=nl`)).text).toContain(`Hoi Sem, Mira nodigt je uit voor SplitIter om samen kosten te delen. Tik om mee te doen: ${url}`);

      const cancelled = await req("POST", `/admin/users/${sem.id}`, { action: "cancel" });
      expect(cancelled.location).toContain("ok=");
      expect(store.pendingInvite(sem.id)).toBeNull();
      const after = (await req("GET", `/admin/u/${sem.id}`)).text;
      expect(after).toContain("There is no invite for Sem right now");
      expect((await req("POST", `/admin/users/${sem.id}`, { action: "invite" })).location).toBe(`/admin/u/${sem.id}?dialog=invite`);
      expect(store.pendingInvite(sem.id)).not.toBeNull();
    });
  });
});
