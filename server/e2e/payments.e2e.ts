// Paying back in the browser: asking with a link, the payer's card, "I paid", Received and Not
// received, changing the link, cancelling, and the buttons of a settle-up suggestion per reader.
// Each change is checked right after it lands, after a reload, and in what the server stored.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { translator } from "../src/i18n";
import { format } from "../src/money";
import { click, eventually, layoutProblems, type Session, startWorld, TEST_MS, text, untranslated, type World } from "./harness";

setDefaultTimeout(TEST_MS);
const en = translator("en");
const nl = translator("nl");

let w: World;
const sessions: Session[] = [];

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});
afterEach(async () => {
  const errors = sessions.flatMap((s) => s.errors.splice(0));
  for (const s of sessions.splice(0)) await s.context.close();
  expect(errors).toEqual([]);
});

const open = async (who: "alex" | "bea" | "chris", opts?: { locale?: string }) => {
  const s = await w.open(w[who].id, opts);
  sessions.push(s);
  return s.page;
};
const state = (id: string, token = w.alex.token) => w.api(token, "GET", `/api/ledgers/${id}`);
const eur = (minor: number) => format(minor, "EUR", "en");

async function nowAndAfterReload(p: Page, check: () => Promise<void>) {
  await check();
  await p.reload();
  await check();
}

/** Alex paid 60.00 for Alex, Bea and Chris: Bea and Chris owe him 20.00 each. */
async function trip() {
  const id = `e2e-pay-${crypto.randomUUID()}`;
  const m = { alex: `${id}-a`, bea: `${id}-b`, chris: `${id}-c` };
  const post = (type: string, data: object) => w.api(w.alex.token, "POST", `/api/ledgers/${id}/events`, { id: crypto.randomUUID(), type, data });
  await post("ledger.created", {
    kind: "group",
    name: "Pay back",
    currency: "EUR",
    members: [
      { id: m.alex, name: "Alex", user: w.alex.id },
      { id: m.bea, name: "Bea", user: w.bea.id },
      { id: m.chris, name: "Chris", user: w.chris.id },
    ],
  });
  await post("entry.created", {
    id: crypto.randomUUID(),
    kind: "expense",
    title: "Boat",
    date: "2026-11-20",
    currency: "EUR",
    amount: 6000,
    rate: null,
    payers: [{ member: m.alex, amount: 6000 }],
    split: { mode: "equal", parts: Object.values(m).map((member) => ({ member, value: 1 })) },
    category: null,
    note: null,
    photo: null,
  });
  return { id, m };
}

const card = (p: Page) => p.locator(".pay-card");
const openDialog = async (p: Page, selector: string, dialog: string) => {
  await click(p, selector);
  expect(new URL(p.url()).searchParams.get("dialog")).toBe(dialog);
};
const confirm = (p: Page) => click(p, ".dialog-actions button[type=submit]");

describe("paying back", () => {
  test("ask with a Tikkie, the payer pays, Not received, pays again, Received", async () => {
    const L = await trip();
    const a = await open("alex");
    await a.goto(`/l/${L.id}?tab=balances`);
    const bea = a.locator(`.settle-card:has(a.pay-ask)`).first();
    expect(await bea.locator(".settle-line").innerText()).toBe(en("settle.pays", { from: "Bea", to: "Alex" }));
    // The person owed asks, or says it came in.
    expect(await bea.locator("a.mark-paid").innerText()).toBe(en("pay.received"));
    await openDialog(a, ".settle-card a.pay-ask", "ask");
    expect(await text(a, ".dialog-title")).toBe(en("pay.ask.title", { name: "Bea" }));
    expect(await a.inputValue("input[name=amount]")).toBe("20.00");
    expect(await a.locator("[data-pay-over]").isHidden()).toBe(true);
    // Lower it, and add a Tikkie.
    await a.fill("input[name=amount]", "15");
    await a.fill("input[name=link]", "https://tikkie.me/pay/Tikkie/abc");
    await confirm(a);
    expect(new URL(a.url()).searchParams.get("tab")).toBe("balances");
    expect(new URL(a.url()).searchParams.get("dialog")).toBeNull();
    await nowAndAfterReload(a, async () => {
      expect(await card(a).count()).toBe(1);
      expect(await text(a, ".pay-card .pay-title")).toBe(en("pay.asked", { name: "Bea" }));
      expect(await text(a, ".pay-card .pay-amount")).toBe(eur(1500));
      expect(await text(a, ".pay-card .pay-site-name")).toBe("Tikkie");
      expect(await a.locator(".pay-card a.pay-link").innerText()).toBe(en("pay.link.change"));
    });
    let st = await state(L.id);
    expect(st.requests).toEqual([expect.objectContaining({ from: L.m.bea, to: L.m.alex, amount: 1500, status: "open", link: "https://tikkie.me/pay/Tikkie/abc" })]);
    const request = st.requests[0].id;

    // A second request makes the two ask for more than Bea owes: the dialog says so as you type.
    await openDialog(a, ".settle-card a.pay-ask", "ask");
    expect(await a.locator("[data-pay-over]").isVisible()).toBe(true);
    await a.fill("input[name=amount]", "5");
    await eventually(async () => expect(await a.locator("[data-pay-over]").isHidden()).toBe(true));
    await a.fill("input[name=amount]", "5.01");
    await eventually(async () => expect(await a.locator("[data-pay-over]").isVisible()).toBe(true));
    await click(a, ".dialog-actions a.btn.text");

    // Bea's side: who asks, the Tikkie to open directly, Alex's IBAN, I paid.
    const b = await open("bea");
    await b.goto(`/l/${L.id}?tab=balances`);
    expect(await text(b, ".pay-card .pay-title")).toBe(en("pay.asks", { name: "Alex" }));
    const pay = b.locator(".pay-card a.pay-open");
    expect(await pay.getAttribute("href")).toBe("https://tikkie.me/pay/Tikkie/abc");
    expect(await pay.getAttribute("target")).toBe("_blank");
    expect(await b.locator(".pay-card .pay-iban").innerText()).toContain("NL91");
    // Her settle card says I paid.
    expect(await b.locator(".settle-card a.mark-paid").first().innerText()).toBe(en("pay.ipaid"));
    await openDialog(b, ".pay-card a.pay-ipaid", "ipaid");
    expect(await text(b, ".dialog-title")).toBe(en("pay.paid.title", { name: "Alex" }));
    await confirm(b);
    await nowAndAfterReload(b, async () => {
      expect(await text(b, ".pay-card .pay-title")).toBe(en("pay.waiting", { name: "Alex" }));
      expect(await b.locator(".pay-card .settle-actions").count()).toBe(0);
    });
    st = await state(L.id);
    const paid = st.entries.find((e: any) => e.request === request);
    expect(paid).toMatchObject({ kind: "payment", amount: 1500, waiting: true });
    // It counts nowhere yet.
    expect(st.members.find((m: any) => m.id === L.m.bea).balance).toBe(-2000);
    expect(st.requests[0]).toMatchObject({ status: "waiting", payment: paid.id });
    await b.goto(`/l/${L.id}`);
    expect(await b.locator(`a[href="/l/${L.id}/e/${paid.id}"] .tag-pill`).innerText()).toBe(en("pay.waiting.tag"));

    // Alex didn't get it, and says why.
    await a.goto(`/l/${L.id}?tab=balances`);
    expect(await text(a, ".pay-card .pay-title")).toBe(en("pay.check", { name: "Bea" }));
    await openDialog(a, ".pay-card a.pay-notreceived", "notreceived");
    await a.fill("input[name=message]", "Nothing on my account");
    await confirm(a);
    await nowAndAfterReload(a, async () => expect(await a.locator(".pay-card .pay-note.pay-not").innerText()).toContain(en("pay.notreceived.mine")));
    st = await state(L.id);
    expect(st.entries.find((e: any) => e.id === paid.id)).toMatchObject({ voided: true, waiting: false, not_received: { message: "Nothing on my account" } });
    expect(st.requests[0]).toMatchObject({ status: "open", payment: null, not_received: { message: "Nothing on my account" } });
    await b.goto(`/l/${L.id}?tab=balances`);
    const note = await b.locator(".pay-card .pay-note.pay-not").innerText();
    expect(note).toContain(en("pay.notreceived.note", { name: "Alex" }));
    expect(note).toContain('"Nothing on my account"');

    // Bea pays again, and Alex confirms it from the dialog a notification's button opens.
    await openDialog(b, ".pay-card a.pay-ipaid", "ipaid");
    await confirm(b);
    st = await state(L.id);
    const again = st.requests[0].payment;
    expect(again).toBeTruthy();
    await a.goto(`/l/${L.id}?tab=balances&dialog=received&e=${again}`);
    expect(await text(a, ".dialog-title")).toBe(en("pay.got.title", { amount: eur(1500), name: "Bea" }));
    await confirm(a);
    await nowAndAfterReload(a, async () => expect(await card(a).count()).toBe(0));
    st = await state(L.id);
    expect(st.requests).toEqual([]);
    expect(st.members.find((m: any) => m.id === L.m.bea).balance).toBe(-500);
    expect(st.activity.map((x: any) => x.text)).toContain(`Alex received ${eur(1500)} from Bea`);
  });

  test("a link: refused without https, replaced, and an unknown site warns; then cancelled", async () => {
    const L = await trip();
    await w.api(w.alex.token, "POST", `/api/ledgers/${L.id}/events`, { id: crypto.randomUUID(), type: "payment.requested", data: { id: "req-link", from: L.m.chris, amount: 2000, link: null } });
    const a = await open("alex");
    await a.goto(`/l/${L.id}?tab=balances`);
    expect(await a.locator(".pay-card .pay-site").count()).toBe(0);
    await openDialog(a, ".pay-card a.pay-link", "link");
    // Save, as in the app.
    expect(await text(a, ".dialog-actions button[type=submit]")).toBe(en("save"));
    await a.fill("input[name=link]", "http://example.org/pay");
    await confirm(a);
    // Refused: the dialog stays with what was typed and why.
    expect(await a.locator(".dialog-layer .supporting").innerText()).toBe(en("pay.link.invalid"));
    expect(await a.inputValue("input[name=link]")).toBe("http://example.org/pay");
    await a.fill("input[name=link]", "https://pay.example.org/x");
    await confirm(a);
    await nowAndAfterReload(a, async () => {
      expect(await text(a, ".pay-card .pay-site-name")).toBe(en("pay.link.unknown"));
      expect(await text(a, ".pay-card .pay-site-sub")).toContain("pay.example.org");
    });
    expect((await state(L.id)).requests[0]).toMatchObject({ link: "https://pay.example.org/x", link_site: null });

    // Chris sees the same warning, then the request goes.
    const c = await open("chris");
    await c.goto(`/l/${L.id}?tab=balances`);
    expect(await text(c, ".pay-card .pay-site-name")).toBe(en("pay.link.unknown"));
    await openDialog(a, ".pay-card a.pay-cancel", "cancelreq");
    await confirm(a);
    await nowAndAfterReload(a, async () => expect(await card(a).count()).toBe(0));
    expect((await state(L.id)).requests).toEqual([]);
    await c.reload();
    expect(await card(c).count()).toBe(0);
  });

  test("the asker records it as received; someone else's mark waits for the receiver", async () => {
    const L = await trip();
    await w.api(w.alex.token, "POST", `/api/ledgers/${L.id}/events`, { id: crypto.randomUUID(), type: "payment.requested", data: { id: "req-got", from: L.m.chris, amount: 2000, link: null } });
    const a = await open("alex");
    await a.goto(`/l/${L.id}?tab=balances`);
    await openDialog(a, ".pay-card a.pay-got", "gotit");
    await confirm(a);
    await nowAndAfterReload(a, async () => expect(await card(a).count()).toBe(0));
    let st = await state(L.id);
    expect(st.members.find((m: any) => m.id === L.m.chris).balance).toBe(0);

    // Chris marks Bea's payment to Alex: it waits for Alex, and Chris sees no card about it.
    const c = await open("chris");
    await c.goto(`/l/${L.id}?tab=balances`);
    expect(await c.locator(".settle-card a.mark-paid").innerText()).toBe(en("settle.mark"));
    await openDialog(c, ".settle-card a.mark-paid", "paid");
    await confirm(c);
    expect(await card(c).count()).toBe(0);
    st = await state(L.id);
    expect(st.entries[0]).toMatchObject({ kind: "payment", waiting: true });
    await a.reload();
    expect(await text(a, ".pay-card .pay-title")).toBe(en("pay.check", { name: "Bea" }));
    await click(a, ".pay-card button.pay-received");
    await nowAndAfterReload(a, async () => expect(await card(a).count()).toBe(0));
    expect((await state(L.id)).members.find((m: any) => m.id === L.m.bea).balance).toBe(0);
  });

  test("in Dutch, on a phone: no untranslated text and nothing cut off", async () => {
    const L = await trip();
    await w.api(w.alex.token, "POST", `/api/ledgers/${L.id}/events`, {
      id: crypto.randomUUID(),
      type: "payment.requested",
      data: { id: "req-nl", from: L.m.bea, amount: 2000, link: "https://bunq.me/alex/20" },
    });
    const b = await open("bea", { locale: "nl" });
    await w.api(w.bea.token, "PATCH", "/api/me", { locale: "nl" });
    try {
      await b.goto(`/l/${L.id}?tab=balances`);
      expect(await text(b, ".pay-card .pay-title")).toBe(nl("pay.asks", { name: "Alex" }));
      expect(await untranslated(b, "nl")).toBeNull();
      expect(await layoutProblems(b)).toEqual([]);
      await openDialog(b, ".pay-card a.pay-ipaid", "ipaid");
      expect(await untranslated(b, "nl")).toBeNull();
    } finally {
      await w.api(w.bea.token, "PATCH", "/api/me", { locale: "en" });
    }
  });
});
