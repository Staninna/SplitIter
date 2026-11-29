import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app";
import { balances, current } from "../src/domain";
import { wireLive } from "../src/http";
import { Store } from "../src/store";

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
