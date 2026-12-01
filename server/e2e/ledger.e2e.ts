// Home, ledgers and everything in them: new ledgers, entries (add, edit, delete, restore, every
// kind and split), repeating entries, settling, members, stats, archive. Each change is checked on
// the page right after it lands, after a reload, and in the API.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { translator } from "../src/i18n";
import { format } from "../src/money";
import { click, DIRECT, eventually, flash, GROUP, PHOTO_ENTRY, type Session, settle, startWorld, TEST_MS, text, type World } from "./harness";

setDefaultTimeout(TEST_MS);
const en = translator("en");

let w: World;
let s: Session;

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});
afterEach(async () => {
  const errors = s?.errors.splice(0) ?? [];
  await s?.context.close();
  expect(errors).toEqual([]);
});

const state = (id: string, token = w.alex.token) => w.api(token, "GET", `/api/ledgers/${id}`);
const eur = (minor: number, cur = "EUR") => format(minor, cur, "en");

async function nowAndAfterReload(p: Page, check: () => Promise<void>) {
  await check();
  await p.reload();
  await check();
}

/** Makes a group ledger through the API, for tests that need a clean one: Alex, Bea, Chris and Dana. */
async function ledger(name: string, others: ("chris" | "dana")[] = ["chris", "dana"], withBea = true) {
  const id = `e2e-${crypto.randomUUID()}`;
  const names = { chris: "Chris", dana: "Dana" };
  const members = [
    { id: `${id}-alex`, name: "Alex", user: w.alex.id },
    ...(withBea ? [{ id: `${id}-bea`, name: "Bea", user: w.bea.id }] : []),
    ...others.map((o, i) => ({ id: `${id}-g${i}`, name: names[o], user: w[o].id })),
  ];
  await w.api(w.alex.token, "POST", `/api/ledgers/${id}/events`, {
    id: crypto.randomUUID(),
    type: "ledger.created",
    data: { kind: "group", name, currency: "EUR", members },
  });
  return { id, m: members.map((x) => x.id) };
}

/** Posts an entry through the API. */
async function entry(ledgerId: string, data: Record<string, unknown>) {
  const id = crypto.randomUUID();
  await w.api(w.alex.token, "POST", `/api/ledgers/${ledgerId}/events`, {
    id: crypto.randomUUID(),
    type: "entry.created",
    data: { id, kind: "expense", title: "Thing", date: "2026-11-20", currency: "EUR", rate: null, category: null, note: null, photo: null, ...data },
  });
  return id;
}

/** Sets the entry form's payers to exactly these members. */
async function setToggles(p: Page, field: string, want: string[]) {
  for (const input of await p.locator(`input.toggle-input[name="${field}"]`).all()) {
    const id = (await input.getAttribute("value"))!;
    const on = await input.isChecked();
    if (on !== want.includes(id)) await p.click(`label[for="${field}-${id}"]`);
  }
}

async function setSplit(p: Page, mode: "equal" | "shares" | "exact", parts: Record<string, string | true>) {
  await p.click(`label.seg:has(input[name="split_mode"][value="${mode}"])`);
  for (const box of await p.locator('.split-rows input[type="checkbox"]').all()) {
    const mid = (await box.getAttribute("name"))!.slice(3);
    const v = parts[mid];
    if (v === undefined) await box.uncheck();
    else {
      await box.check();
      if (mode === "shares") await p.fill(`input[name="share_${mid}"]`, String(v));
      if (mode === "exact") await p.fill(`input[name="exact_${mid}"]`, String(v));
    }
  }
}

const save = (p: Page) => click(p, ".form-bar button[type=submit]");

/** Opens the dialog, sheet or menu behind a link, and checks it is the one asked for. */
async function openDialog(p: Page, selector: string, dialog: string) {
  await click(p, selector);
  expect(new URL(p.url()).searchParams.get("dialog")).toBe(dialog);
  expect(await p.locator(".dialog-layer").count()).toBe(1);
}

const confirmDialog = (p: Page) => click(p, ".dialog-actions button[type=submit]");

/** Picks a currency as the app does: the pill opens the picker, a tap on the currency sets it. */
async function pickCurrency(p: Page, code: string) {
  await p.click(".currency-pill");
  await eventually(async () => expect(await p.locator(".currency-dialog").count()).toBe(1));
  expect(new URL(p.url()).searchParams.get("dialog")).toBe("currency");
  await p.fill(".currency-search input[name=q]", code.toLowerCase());
  await p.click(`.currency-option[data-pick="${code}"]`);
  expect(await p.locator(".dialog-layer").count()).toBe(0);
  expect(await p.inputValue('input[name="currency"]')).toBe(code);
  expect(await text(p, ".currency-pill .currency-code")).toBe(code);
}

/** Taps the scrim beside the dialog, not under it: the dialog sits in the middle of the screen. */
const tapScrim = (p: Page) => settle(p, () => p.locator(".dialog-layer .scrim").click({ position: { x: 8, y: 8 } }));

describe("home", () => {
  test("shows the ledgers, balances and people the server computed", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/");
    const ledgers = (await w.api(w.alex.token, "GET", "/api/ledgers")) as any[];
    const rows = p.locator("main .list > a.list-item");
    expect(await rows.count()).toBe(ledgers.filter((l) => !l.archived).length);
    for (const l of ledgers.filter((x) => !x.archived)) {
      const row = p.locator(`main a.list-item[href="/l/${l.id}"]`);
      expect(await text(p, `main a.list-item[href="/l/${l.id}"] .li-title`)).toBe(l.name);
      expect(await row.locator(".pill").innerText()).toBe(l.balance === 0 ? "✓" : eur(Math.abs(l.balance), l.currency));
    }
    const totals = (await w.api(w.alex.token, "GET", "/api/people/totals")) as any[];
    expect(await text(p, ".home-hero .hero-amount")).toBe(eur(Math.abs(totals[0].amount), totals[0].currency));
    const people = (await w.api(w.alex.token, "GET", "/api/people")) as any[];
    expect(await p.locator(".person-card").count()).toBe(people.length);
    for (const person of people) {
      const card = p.locator(".person-card", { has: p.locator(".person-name", { hasText: person.name }) });
      expect(await card.locator(".person-amount").first().innerText()).toBe(eur(Math.abs(person.totals[0].amount), person.totals[0].currency));
    }
  });

  test("the profile and admin buttons lead there", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/");
    await click(p, ".top-actions a.profile-btn");
    expect(new URL(p.url()).pathname).toBe("/me");
    await click(p, ".top-bar .nav-icon");
    await click(p, '.top-actions a[href="/admin"]');
    expect(new URL(p.url()).pathname).toBe("/admin");
  });
});

describe("new ledger", () => {
  test("a group with accounts, and no guests any more", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/");
    await click(p, ".fab");
    expect(new URL(p.url()).pathname).toBe("/new");
    await p.fill('input[name="name"]', "Flat");
    await pickCurrency(p, "GBP");
    // The picker opened over the form: what was typed is still there.
    expect(await p.inputValue('input[name="name"]')).toBe("Flat");
    await p.click(`label[for="users-${w.bea.id}"]`);
    await p.click(`label[for="users-${w.chris.id}"]`);
    // Everyone is an account: there is no field for a guest's name.
    expect(await p.locator('textarea[name="guests"], input[name="guest"]').count()).toBe(0);
    await click(p, ".create-btn");
    const id = new URL(p.url()).pathname.split("/").pop()!;
    expect(new URL(p.url()).pathname).toBe(`/l/${id}`);
    await nowAndAfterReload(p, async () => expect(await text(p, ".top-title")).toBe("Flat"));
    const st = await state(id);
    expect(st.currency).toBe("GBP");
    expect(st.members.map((m: any) => m.name)).toEqual(["Alex", "Bea", "Chris"]);
    expect(st.members.map((m: any) => m.user)).toEqual([w.alex.id, w.bea.id, w.chris.id]);
    await p.goto("/");
    expect(await p.locator(`main a.list-item[href="/l/${id}"]`).count()).toBe(1);
  });

  test("a one-on-one with nobody picked says why and keeps the form", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/new?kind=direct");
    await pickCurrency(p, "USD");
    // Create waits for a person, as in the app. Sent anyway, the server says why.
    expect(await p.locator(".create-btn").evaluate((b) => getComputedStyle(b).pointerEvents)).toBe("none");
    expect(await p.locator('input[name="guest"]').count()).toBe(0);
    await settle(p, () => p.evaluate(() => (document.getElementById("new-form") as HTMLFormElement).requestSubmit()));
    expect((await flash(p)).err).toBe(en("new.with.need"));
    expect(await p.isChecked('input[name="kind"][value="direct"]')).toBe(true);
    expect(await p.inputValue('input[name="currency"]')).toBe("USD");
  });
});

describe("entries", () => {
  test("add an equal expense; the list, balances and API agree", async () => {
    const L = await ledger("Dinner club");
    const [alex, bea, cleo, dan] = L.m;
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}`);
    // No expenses yet: the empty state's button stands in for the FAB.
    expect(await p.locator(".fab").count()).toBe(0);
    expect(await text(p, "#empty-add")).toBe(en("ledger.addexpense"));
    await click(p, "#empty-add");
    expect(new URL(p.url()).pathname).toBe(`/l/${L.id}/add`);
    await p.fill('input[name="amount"]', "30.00");
    await p.fill('input[name="title"]', "Pizza");
    await p.click('label.chip:has(input[name="category"][value="eating_out"])');
    await save(p);
    expect(new URL(p.url()).pathname).toBe(`/l/${L.id}`);
    await nowAndAfterReload(p, async () => {
      expect(await text(p, "main a.list-item.entry .li-title")).toBe("Pizza");
      expect(await text(p, "main a.list-item.entry .li-amount")).toBe(eur(3000));
      expect(await text(p, ".ledger-hero .hero-amount")).toBe(eur(2250));
    });
    const st = await state(L.id);
    const e = st.entries[0];
    expect(e).toMatchObject({ title: "Pizza", amount: 3000, category: "eating_out", payers: [{ member: alex, amount: 3000 }] });
    expect(e.split).toEqual({ mode: "equal", parts: [alex, bea, cleo, dan].map((member) => ({ member, value: 1 })) });
    await click(p, `.tabs a[href="/l/${L.id}?tab=balances"]`);
    for (const m of st.members) {
      const row = p.locator("main .list .list-item", { has: p.locator(".name", { hasText: m.name }) });
      expect(await row.locator(".pill").innerText()).toBe(m.balance === 0 ? en("bal.zero") : (m.balance > 0 ? "+" : "") + eur(m.balance));
    }
  });

  test("edit an entry to shares; the form shows what is stored", async () => {
    const L = await ledger("Edits");
    const [alex, bea, cleo, dan] = L.m;
    const eid = await entry(L.id, { amount: 4000, payers: [{ member: alex, amount: 4000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/e/${eid}`);
    await click(p, `.top-actions a[href="/l/${L.id}/e/${eid}/edit"]`);
    await p.fill('input[name="amount"]', "50");
    await p.fill('input[name="title"]', "Groceries");
    await setSplit(p, "shares", { [alex]: "2", [bea]: "1", [cleo]: "1" });
    await save(p);
    expect(new URL(p.url()).pathname).toBe(`/l/${L.id}/e/${eid}`);
    await nowAndAfterReload(p, async () => {
      expect(await text(p, ".entry-hero .hero-amount")).toBe(eur(5000));
      expect(await p.locator("ol.list li.version").count()).toBe(2);
    });
    const e = (await state(L.id)).entries.find((x: any) => x.id === eid);
    expect(e.split).toEqual({ mode: "shares", parts: [ { member: alex, value: 2 }, { member: bea, value: 1 }, { member: cleo, value: 1 } ] });
    expect(e.version).toBe(2);
    // The edit form opens on what was stored.
    await p.goto(`/l/${L.id}/e/${eid}/edit`);
    expect(await p.inputValue('input[name="amount"]')).toBe("50.00");
    expect(await p.isChecked('input[name="split_mode"][value="shares"]')).toBe(true);
    expect(await p.inputValue(`input[name="share_${alex}"]`)).toBe("2");
    expect(await p.isChecked(`input[name="in_${dan}"]`)).toBe(false);
    expect(await p.isChecked(`input[name="in_${bea}"]`)).toBe(true);
  });

  test("exact amounts and two payers; the form shows what is stored", async () => {
    const L = await ledger("Exact");
    const [alex, bea, cleo] = L.m;
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/add`);
    await p.fill('input[name="amount"]', "20");
    await p.fill('input[name="title"]', "Tickets");
    await setToggles(p, "payer", [alex, bea]);
    await p.fill(`input[name="pay_${alex}"]`, "12");
    await p.fill(`input[name="pay_${bea}"]`, "8");
    await setSplit(p, "exact", { [alex]: "5", [bea]: "5", [cleo]: "10" });
    await save(p);
    expect((await flash(p)).err).toBeNull();
    const e = (await state(L.id)).entries[0];
    expect(e.payers).toEqual([ { member: alex, amount: 1200 }, { member: bea, amount: 800 } ]);
    expect(e.split).toEqual({ mode: "exact", parts: [ { member: alex, value: 500 }, { member: bea, value: 500 }, { member: cleo, value: 1000 } ] });
    await p.goto(`/l/${L.id}/e/${e.id}/edit`);
    expect(await p.isChecked('input[name="split_mode"][value="exact"]')).toBe(true);
    expect(await p.inputValue(`input[name="exact_${cleo}"]`)).toBe("10.00");
    expect(await p.isChecked(`input#payer-${bea}`)).toBe(true);
    expect(await p.inputValue(`input[name="pay_${bea}"]`)).toBe("8.00");
  });

  test("a form error says why and keeps what was typed", async () => {
    const L = await ledger("Errors");
    const [alex, bea, cleo] = L.m;
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/add`);
    await p.fill('input[name="amount"]', "20");
    await p.fill('input[name="title"]', "Lunch");
    await p.fill('textarea[name="note"]', "at the station");
    await setSplit(p, "exact", { [alex]: "5", [bea]: "5", [cleo]: "5" });
    await save(p);
    expect((await flash(p)).err).toBe(en("form.err.exact"));
    expect(await p.inputValue('input[name="amount"]')).toBe("20");
    expect(await p.inputValue('input[name="title"]')).toBe("Lunch");
    expect(await p.inputValue('textarea[name="note"]')).toBe("at the station");
    expect(await p.isChecked('input[name="split_mode"][value="exact"]')).toBe(true);
    expect(await p.inputValue(`input[name="exact_${cleo}"]`)).toBe("5");
    expect((await state(L.id)).entries.length).toBe(0);
  });

  test("delete and restore", async () => {
    const L = await ledger("Deletes");
    const eid = await entry(L.id, { amount: 1000, payers: [{ member: L.m[0], amount: 1000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/e/${eid}`);
    // Deleting asks first, as in the app.
    await openDialog(p, ".top-actions a.delete-entry", "delete");
    expect(await text(p, ".dialog-title")).toBe(en("entry.delete.title"));
    await confirmDialog(p);
    await nowAndAfterReload(p, async () => {
      expect(await p.locator(".entry-hero .hero-amount.voided").count()).toBe(1);
      expect(await p.locator(`form[action="/l/${L.id}/e/${eid}/restore"]`).count()).toBe(1);
    });
    expect((await state(L.id)).entries[0].voided).toBe(true);
    await p.goto(`/l/${L.id}`);
    expect(await p.locator("a.list-item.entry.voided").count()).toBe(1);
    expect(await text(p, ".ledger-hero")).toContain(en("hero.zero"));
    await p.goto(`/l/${L.id}/e/${eid}`);
    await click(p, `form[action="/l/${L.id}/e/${eid}/restore"] button`);
    await nowAndAfterReload(p, async () => expect(await p.locator(".entry-hero .hero-amount.voided").count()).toBe(0));
    expect((await state(L.id)).entries[0].voided).toBe(false);
  });

  test("a cancelled delete deletes nothing", async () => {
    const L = await ledger("Keep");
    const eid = await entry(L.id, { amount: 1000, payers: [{ member: L.m[0], amount: 1000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/e/${eid}`);
    await openDialog(p, ".top-actions a.delete-entry", "delete");
    await click(p, ".dialog-actions a.btn");
    expect(await p.locator(".dialog-layer").count()).toBe(0);
    expect(await p.locator(".entry-hero .hero-amount.voided").count()).toBe(0);
    // The scrim closes it too.
    await openDialog(p, ".top-actions a.delete-entry", "delete");
    await tapScrim(p);
    expect(await p.locator(".dialog-layer").count()).toBe(0);
    expect((await state(L.id)).entries[0].voided).toBe(false);
  });

  test("income, a loan and a payment", async () => {
    const L = await ledger("Kinds");
    const [alex, bea, cleo] = L.m;
    s = await w.open(w.alex.id);
    const p = s.page;
    for (const kind of ["income", "transfer", "payment"] as const) {
      await p.goto(`/l/${L.id}/add`);
      await p.click(`label.seg:has(input[name="kind"][value="${kind}"])`);
      await p.fill('input[name="amount"]', "9");
      if (kind === "income") {
        await p.fill('input[name="title"]', "Deposit");
      } else {
        await p.click(`label[for="from-${bea}"]`);
        await p.click(`label[for="to-${cleo}"]`);
      }
      await save(p);
      expect((await flash(p)).err).toBeNull();
    }
    const st = await state(L.id);
    const by = (k: string) => st.entries.find((e: any) => e.kind === k);
    expect(by("income")).toMatchObject({ title: "Deposit", amount: 900, payers: [{ member: alex, amount: 900 }] });
    for (const k of ["transfer", "payment"]) {
      expect(by(k)).toMatchObject({ amount: 900, payers: [{ member: bea, amount: 900 }], split: { mode: "exact", parts: [{ member: cleo, value: 900 }] }, category: null });
    }
    // The edit form of a loan opens with its two people picked.
    await p.goto(`/l/${L.id}/e/${by("transfer").id}/edit`);
    expect(await p.isChecked('input[name="kind"][value="transfer"]')).toBe(true);
    expect(await p.isChecked(`input#from-${bea}`)).toBe(true);
    expect(await p.isChecked(`input#to-${cleo}`)).toBe(true);
  });

  test("another currency needs a rate and converts on the server", async () => {
    const L = await ledger("Abroad");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/add`);
    expect(await p.isVisible(".rate-field")).toBe(false);
    await pickCurrency(p, "USD");
    await eventually(async () => expect(await p.isVisible(".rate-field")).toBe(true));
    await p.fill('input[name="amount"]', "10");
    await p.fill('input[name="title"]', "Taxi");
    await p.fill('input[name="rate"]', "0.9");
    await save(p);
    expect((await flash(p)).err).toBeNull();
    const e = (await state(L.id)).entries[0];
    expect(e).toMatchObject({ currency: "USD", amount: 1000, rate: "0.9", converted: 900 });
    await p.goto(`/l/${L.id}/e/${e.id}/edit`);
    expect(await p.inputValue('input[name="currency"]')).toBe("USD");
    expect(await p.inputValue('input[name="rate"]')).toBe("0.9");
    expect(await p.isVisible(".rate-field")).toBe(true);
  });

  test("a new category from the form", async () => {
    const L = await ledger("Cats");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}/add`);
    await p.fill('input[name="amount"]', "12");
    await p.fill('input[name="title"]', "Food");
    // The app's dialog: an emoji and a name, added to the ledger right away.
    await p.click(".category-chips a.chip.new");
    await eventually(async () => expect(await p.locator(".category-dialog").count()).toBe(1));
    expect(new URL(p.url()).searchParams.get("dialog")).toBe("category");
    await p.fill('.category-dialog input[name="emoji"]', "🐶");
    await p.fill('.category-dialog input[name="name"]', "Dog");
    await p.click(".category-dialog .dialog-actions button[type=submit]");
    await eventually(async () => expect(await p.locator(".category-chips label", { hasText: "Dog" }).count()).toBe(1));
    expect(await p.locator(".dialog-layer").count()).toBe(0);
    const cat = (await state(L.id)).categories.find((c: any) => c.name === "Dog");
    expect(cat).toMatchObject({ emoji: "🐶", builtin: false });
    // The form kept what was typed; the new category is there to pick.
    expect(await p.inputValue('input[name="amount"]')).toBe("12");
    expect(await p.inputValue('input[name="title"]')).toBe("Food");
    await p.click(`label.chip:has(input[name="category"][value="${cat.id}"])`);
    await save(p);
    const st = await state(L.id);
    expect(st.entries[0].category).toBe(cat.id);
    await p.goto(`/l/${L.id}/e/${st.entries[0].id}/edit`);
    expect(await p.isChecked(`input[name="category"][value="${cat.id}"]`)).toBe(true);
  });

  test("a receipt photo uploads with the entry", async () => {
    const L = await ledger("Photos");
    s = await w.open(w.alex.id);
    const p = s.page;
    const shot = await p.screenshot({ type: "jpeg", quality: 70 });
    await p.goto(`/l/${L.id}/add`);
    await p.setInputFiles(".photo-input", { name: "receipt.jpg", mimeType: "image/jpeg", buffer: shot });
    await eventually(async () => expect(await p.locator(".photo-preview img").count()).toBe(1));
    expect(await p.isVisible(".photo-remove")).toBe(true);
    await p.fill('input[name="amount"]', "5");
    await p.fill('input[name="title"]', "Coffee");
    await save(p);
    const e = (await state(L.id)).entries[0];
    expect(e.photo).toBeTruthy();
    await p.goto(`/l/${L.id}/e/${e.id}`);
    await eventually(async () => expect(await p.locator(".photo img").evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0));
    // Removing it in the edit form stores a version without it.
    await p.goto(`/l/${L.id}/e/${e.id}/edit`);
    expect(await p.locator(".photo-preview img").count()).toBe(1);
    await p.click(".photo-remove");
    await save(p);
    expect((await state(L.id)).entries[0].photo).toBeNull();
  });

  test("the photo entry shows its photo and history", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}/e/${PHOTO_ENTRY}`);
    expect(await p.locator(".photo img").count()).toBe(1);
    await eventually(async () => expect(await p.locator(".photo img").evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0));
    expect(await p.locator("ol.list li.version").count()).toBe(2);
    expect(await text(p, ".note")).toBe("Tip included");
  });
});

describe("repeating entries", () => {
  test("a rule on its own, edited and stopped", async () => {
    const L = await ledger("Subscriptions");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}?tab=recurring`);
    // Nothing repeats yet: one empty state, its button the way in.
    expect(await p.locator("#new-rule").count()).toBe(0);
    expect(await text(p, ".empty-title")).toBe(en("rules.none.title"));
    await click(p, "#empty-new-rule");
    await p.fill('input[name="amount"]', "15");
    await p.fill('input[name="title"]', "Music");
    await p.fill('input[name="repeat_interval"]', "2");
    await p.click('label.seg:has(input[name="repeat"][value="week"])');
    await save(p);
    expect(new URL(p.url()).search).toBe("?tab=recurring");
    let st = await state(L.id);
    // Asks first unless told otherwise, as in the app.
    expect(st.rules[0]).toMatchObject({ mode: "confirm", every: "week", interval: 2 });
    const rid = st.rules[0].id;
    // The rule's menu, as in the app: Edit and Stop.
    await openDialog(p, `#rule-${rid} a.rule-menu`, "rule");
    await click(p, `.dropdown a.dropdown-item[href="/l/${L.id}/rules/${rid}/edit"]`);
    // The form opens on the stored schedule.
    expect(await p.inputValue('input[name="repeat_interval"]')).toBe("2");
    expect(await p.isChecked('input[name="repeat"][value="week"]')).toBe(true);
    expect(await p.isChecked('input[name="repeat_mode"][value="confirm"]')).toBe(true);
    await p.click('label.seg:has(input[name="repeat_mode"][value="auto"])');
    await p.fill('input[name="amount"]', "17");
    await save(p);
    st = await state(L.id);
    expect(st.rules[0]).toMatchObject({ id: rid, mode: "auto", interval: 2, template: { amount: 1700 } });
    await p.goto(`/l/${L.id}/rules/${rid}/edit`);
    expect(await p.isChecked('input[name="repeat_mode"][value="auto"]')).toBe(true);
    expect(await p.inputValue('input[name="amount"]')).toBe("17.00");
    await p.goto(`/l/${L.id}?tab=recurring`);
    // Tapping the row edits it too.
    await click(p, `#rule-${rid}`);
    expect(new URL(p.url()).pathname).toBe(`/l/${L.id}/rules/${rid}/edit`);
    await p.goto(`/l/${L.id}?tab=recurring`);
    await openDialog(p, `#rule-${rid} a.rule-menu`, "rule");
    await openDialog(p, ".dropdown a.dropdown-item.danger", "stop");
    await confirmDialog(p);
    expect(new URL(p.url()).searchParams.get("tab")).toBe("recurring");
    await nowAndAfterReload(p, async () => {
      expect(await text(p, `#rule-${rid}`)).toContain(en("rule.stopped"));
      expect(await p.locator(`#rule-${rid} a.rule-menu`).count()).toBe(0);
    });
    expect((await state(L.id)).rules[0].stopped).toBe(true);
  });

  test("a due entry: add it, and skip another", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}`);
    expect(await text(p, ".due-card .due-title")).toBe(en("due.question", { title: "Cleaning" }));
    // As in the app, "Add it" adds the entry at once and stays on the ledger.
    await click(p, ".due-card form.due-add button");
    expect(new URL(p.url()).pathname).toBe(`/l/${GROUP}`);
    await nowAndAfterReload(p, async () => {
      expect(await p.locator(".due-card").count()).toBe(0);
      expect(await p.locator("a.list-item.entry .li-title", { hasText: "Cleaning" }).count()).toBe(1);
    });
    let st = await state(GROUP);
    expect(st.due).toEqual([]);
    expect(st.entries.find((e: any) => e.title === "Cleaning")).toMatchObject({ amount: 8000, date: "2026-11-28", rule: "pixel-rule-cleaning", occurrence: "2026-11-28" });

    // A second rule that asks, due today, skipped.
    const L = await ledger("Skips");
    await w.api(w.alex.token, "POST", `/api/ledgers/${L.id}/events`, {
      id: crypto.randomUUID(),
      type: "rule.created",
      data: {
        id: "e2e-rule-water",
        mode: "confirm",
        every: "month",
        interval: 1,
        start: "2026-10-28",
        end: null,
        template: { kind: "expense", title: "Water", currency: "EUR", amount: 3000, rate: null, payers: [{ member: L.m[0], amount: 3000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) }, category: "bills", note: null, photo: null },
      },
    });
    await p.goto(`/l/${L.id}`);
    expect(await p.locator(".due-card").count()).toBe(1);
    await click(p, ".due-card form.due-skip button");
    await nowAndAfterReload(p, async () => expect(await p.locator(".due-card").count()).toBe(0));
    st = await state(L.id);
    expect(st.due).toEqual([]);
    expect(st.entries).toEqual([]);
  });
});

describe("settle up", () => {
  test("mark a suggested payment as paid", async () => {
    const L = await ledger("Settle");
    const [alex] = L.m;
    await entry(L.id, { amount: 4000, payers: [{ member: alex, amount: 4000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}`);
    await click(p, ".ledger-hero a.hero-btn");
    expect(new URL(p.url()).search).toBe("?tab=balances");
    const before = (await state(L.id)).settle;
    expect(await p.locator(".settle-card").count()).toBe(before.length);
    expect(await text(p, ".settle-card .settle-amount")).toBe(eur(before[0].amount));
    // Alex is owed: his own "Received" counts at once.
    await openDialog(p, ".settle-card a.mark-paid", "paid");
    expect(await text(p, ".dialog-title")).toBe(en("pay.got.title", { amount: eur(before[0].amount), name: "Bea" }));
    await confirmDialog(p);
    expect(new URL(p.url()).searchParams.get("tab")).toBe("balances");
    await nowAndAfterReload(p, async () => expect(await p.locator(".settle-card").count()).toBe(before.length - 1));
    const st = await state(L.id);
    expect(st.settle).toHaveLength(before.length - 1);
    expect(st.entries[0]).toMatchObject({ kind: "payment", amount: before[0].amount, payers: [{ member: before[0].from }], split: { parts: [{ member: before[0].to }] } });
  });

  test("the IBAN and QR code of who gets paid", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}?tab=balances`);
    const st = await state(GROUP);
    const toAlex = st.settle.filter((x: any) => x.to === "m-alex");
    expect(await p.locator(".settle-card .settle-iban").count()).toBeGreaterThanOrEqual(toAlex.length);
    expect(toAlex.length).toBeGreaterThan(0);
    const i = st.settle.findIndex((x: any) => x.to === "m-alex");
    await openDialog(p, `.settle-card a.payment-qr[href$="i=${i}"]`, "qr");
    expect(await p.locator(".qr-dialog .qr-card svg").count()).toBe(1);
    expect(await text(p, ".qr-dialog .qr-amount")).toBe(eur(st.settle[i].amount));
  });
});

describe("members", () => {
  const names = (p: Page) => p.locator(".members-list .li-title .name").allInnerTexts();
  const member = (st: any, id: string) => st.members.find((m: any) => m.id === id);

  test("add an account with one tap, leave at zero and rejoin", async () => {
    const L = await ledger("Joiners", [], false);
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}?tab=members`);
    await openDialog(p, "#add-member a", "add");
    // Accounts only: no field for a guest's name.
    expect(await p.locator('.sheet input[name="guest"]').count()).toBe(0);
    await click(p, `.sheet form:has(input[name="user"][value="${w.bea.id}"]) button`);
    let st = await state(L.id);
    const bea = st.members.find((m: any) => m.user === w.bea.id);
    expect(bea).toBeTruthy();
    await nowAndAfterReload(p, async () => expect(await names(p)).toContain("Bea"));

    await openDialog(p, `#member-${bea.id} a.member-menu`, "member");
    await openDialog(p, ".dropdown a.dropdown-item.danger", "leave");
    expect(await text(p, ".dialog-title")).toBe(en("member.remove.title", { name: "Bea" }));
    await confirmDialog(p);
    st = await state(L.id);
    expect(member(st, bea.id).left).toBe(true);
    await nowAndAfterReload(p, async () => expect(await p.locator(`#member-${bea.id} .tag-pill`, { hasText: en("member.left") }).count()).toBe(1));

    await openDialog(p, `#member-${bea.id} a.member-menu`, "member");
    await click(p, ".dropdown form button.dropdown-item");
    expect(member(await state(L.id), bea.id).left).toBe(false);
    await nowAndAfterReload(p, async () => expect(await p.locator(`#member-${bea.id} .tag-pill`, { hasText: en("member.left") }).count()).toBe(0));
  });

  test("leaving with a balance is not offered", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    const st = await state(GROUP);
    const owing = st.members.find((m: any) => m.balance !== 0);
    await p.goto(`/l/${GROUP}?tab=members`);
    await openDialog(p, `#member-${owing.id} a.member-menu`, "member");
    expect(await p.locator(".dropdown .dropdown-item.danger.disabled").count()).toBe(1);
    // Not even by address.
    await p.goto(`/l/${GROUP}?tab=members&dialog=leave&m=${owing.id}`);
    expect(await p.locator(".dialog-layer").count()).toBe(0);
  });
});

describe("tabs", () => {
  test("stats ranges show the server's totals", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}?tab=stats`);
    const all = await w.api(w.alex.token, "GET", `/api/ledgers/${GROUP}/stats`);
    expect(await text(p, ".stat-amount")).toBe(eur(all.total));
    expect(await text(p, ".stats-range .seg.active")).toBe(en("stats.range.all"));
    await click(p, `.stats-range a[href="/l/${GROUP}?tab=stats&from=2026-11-01"]`);
    const month = await w.api(w.alex.token, "GET", `/api/ledgers/${GROUP}/stats?from=2026-11-01`);
    await nowAndAfterReload(p, async () => {
      expect(await text(p, ".stats-range .seg.active")).toBe(en("stats.range.month"));
      expect(await text(p, ".stat-amount")).toBe(eur(month.total));
    });
    await click(p, `.stats-range a[href="/l/${GROUP}?tab=stats&range=custom"]`);
    // Picking a date applies it, as in the app: no Apply button.
    await settle(p, () => p.fill('.filters input[name="from"]', "2026-11-02"));
    await settle(p, () => p.fill('.filters input[name="to"]', "2026-11-04"));
    const range = await w.api(w.alex.token, "GET", `/api/ledgers/${GROUP}/stats?from=2026-11-02&to=2026-11-04`);
    await nowAndAfterReload(p, async () => {
      expect(await text(p, ".stats-range .seg.active")).toBe(en("stats.custom"));
      expect(await p.inputValue('.filters input[name="from"]')).toBe("2026-11-02");
      expect(await p.inputValue('.filters input[name="to"]')).toBe("2026-11-04");
      expect(await text(p, '.filters input[name="from"] ~ .date-text')).toBe("Nov 2, 2026");
      expect(await text(p, ".stat-amount")).toBe(eur(range.total));
    });
  });

  test("every tab renders and marks itself", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}`);
    for (const tab of ["balances", "stats", "recurring", "members", "activity", "entries"]) {
      await click(p, `.tabs a[href="/l/${GROUP}?tab=${tab}"]`);
      expect(await text(p, ".tabs .tab.active")).toBe(en("tab." + tab));
      // The picked tab shows whole on a phone, even at the row's far end.
      const fit = await p.$eval(".tabs", (row) => {
        const r = row.getBoundingClientRect();
        const a = row.querySelector(".tab.active")!.getBoundingClientRect();
        return a.left >= r.left && a.right <= r.right;
      });
      expect(fit).toBe(true);
      // Members says each balance once, in words; the pills are on Balances.
      if (tab === "members") expect(await p.locator(".members-row .pill").count()).toBe(0);
    }
    const st = await state(GROUP);
    await click(p, `.tabs a[href="/l/${GROUP}?tab=activity"]`);
    expect(await p.locator("main ol.activity > li").count()).toBe(st.activity.length);
  });

  test("a tap that can't reach the server says so, and Try again sends it again", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}`);
    const snack = p.locator("#snackbar.show");

    // No connection: the page stays, the snackbar says why and offers Try again.
    await s.context.setOffline(true);
    await p.locator(`.tabs a[href="/l/${GROUP}?tab=members"]`).click();
    await snack.filter({ hasText: en("error.offline") }).waitFor();
    expect(await text(p, ".tabs .tab.active")).toBe(en("tab.entries"));
    await s.context.setOffline(false);
    await click(p, "#snackbar .snack-action");
    expect(await text(p, ".tabs .tab.active")).toBe(en("tab.members"));
    expect(await snack.count()).toBe(0);

    // The server fails: the same, with its own words.
    const stats = `**/l/${GROUP}?tab=stats`;
    await p.route(stats, (r) => r.fulfill({ status: 500, body: "down" }));
    await p.locator(`.tabs a[href="/l/${GROUP}?tab=stats"]`).click();
    await snack.filter({ hasText: en("error.failed") }).waitFor();
    expect(await text(p, "#snackbar .snack-action")).toBe(en("retry"));
    await p.unroute(stats);
    await click(p, "#snackbar .snack-action");
    expect(await text(p, ".tabs .tab.active")).toBe(en("tab.stats"));
    // The browser logs the failed requests; they were the point of this test.
    s.errors.splice(0);
  });

  test("a page that takes a moment shows a bar along the top until it arrives", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}`);
    const slow = `**/l/${GROUP}?tab=balances`;
    await p.route(slow, async (r) => {
      await Bun.sleep(1500);
      await r.continue();
    });
    const bar = p.locator("html.loading");
    await p.locator(`.tabs a[href="/l/${GROUP}?tab=balances"]`).click();
    await bar.waitFor({ state: "attached" });
    expect(await p.evaluate(() => getComputedStyle(document.body, "::after").height)).toBe("4px");
    await eventually(async () => expect(await text(p, ".tabs .tab.active")).toBe(en("tab.balances")));
    expect(await bar.count()).toBe(0);
    // A quick one shows none.
    await p.unroute(slow);
    await click(p, `.tabs a[href="/l/${GROUP}?tab=stats"]`);
    expect(await bar.count()).toBe(0);
  });
});

describe("ledger settings", () => {
  test("the top bar's menu has the app's items", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}?tab=balances`);
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    expect((await p.locator(".dropdown .dropdown-item").allInnerTexts()).map((x) => x.trim())).toEqual([
      en("more.rename"),
      en("more.categories"),
      en("more.archive"),
      en("more.export.csv"),
      en("more.export.json"),
      en("more.delete"),
    ]);
    // The page under it stays the tab it was opened on; the scrim closes it.
    expect(await text(p, ".tabs .tab.active")).toBe(en("tab.balances"));
    await tapScrim(p);
    expect(new URL(p.url()).search).toBe("?tab=balances");
  });

  test("rename from the menu", async () => {
    const L = await ledger("Old name");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}?tab=members`);
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    await openDialog(p, `.dropdown a.dropdown-item[href*="dialog=rename"]`, "rename");
    expect(await p.inputValue('.dialog input[name="name"]')).toBe("Old name");
    await p.fill('.dialog input[name="name"]', "New name");
    await confirmDialog(p);
    // Back on the tab it was opened from.
    expect(new URL(p.url()).search).toBe("?tab=members");
    await nowAndAfterReload(p, async () => {
      expect(await text(p, ".top-title")).toBe("New name");
      expect(await p.title()).toContain("New name");
    });
    expect((await state(L.id)).name).toBe("New name");
    await p.goto("/");
    expect(await p.locator(`a[href="/l/${L.id}"]`, { hasText: "New name" }).count()).toBe(1);

    // A blank name is refused in the dialog, which keeps what was typed.
    await p.goto(`/l/${L.id}?dialog=rename`);
    await p.fill('.dialog input[name="name"]', "   ");
    await confirmDialog(p);
    expect(await p.locator(".dialog .field.invalid .supporting").count()).toBe(1);
    expect(await p.inputValue('.dialog input[name="name"]')).toBe("   ");
    expect((await state(L.id)).name).toBe("New name");
  });

  test("add a category from the categories sheet", async () => {
    const L = await ledger("Cats");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}`);
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    await openDialog(p, `.dropdown a.dropdown-item[href*="dialog=categories"]`, "categories");
    await p.fill('.sheet input[name="emoji"]', "🎸");
    await p.fill('.sheet input[name="name"]', "Music");
    await click(p, ".sheet form button[type=submit]");
    // The sheet stays open with the new one in it, as in the app.
    await nowAndAfterReload(p, async () => {
      expect(new URL(p.url()).searchParams.get("dialog")).toBe("categories");
      expect(await p.locator(".sheet .cat-chip", { hasText: "Music" }).count()).toBe(1);
      expect(await text(p, ".sheet .cat-chip:has-text('Music') .badge")).toBe("🎸");
    });
    expect((await state(L.id)).categories.some((c: any) => c.name === "Music" && c.emoji === "🎸")).toBe(true);
    // The entry form offers it.
    await p.goto(`/l/${L.id}/add`);
    expect(await p.locator(".category-chips label", { hasText: "Music" }).count()).toBe(1);
  });

  test("a category of the ledger's own: change it, then remove it; its entries keep it", async () => {
    const L = await ledger("Own cats");
    await w.api(w.alex.token, "POST", `/api/ledgers/${L.id}/events`, { id: crypto.randomUUID(), type: "category.added", data: { id: "cat-music", name: "Music", emoji: "🎸" } });
    const old = await entry(L.id, { title: "Concert", amount: 4000, category: "cat-music", payers: [{ member: L.m[0], amount: 4000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}?dialog=categories`);
    // Built-in ones don't open; the ledger's own one does.
    expect(await p.locator(".sheet a.cat-chip").count()).toBe(1);
    await openDialog(p, '.sheet a.cat-chip[data-category="cat-music"]', "category-edit");
    expect(await p.inputValue('.dialog input[name="name"]')).toBe("Music");
    expect(await p.inputValue('.dialog input[name="emoji"]')).toBe("🎸");
    await p.fill('.dialog input[name="name"]', "Gigs");
    await p.fill('.dialog input[name="emoji"]', "🎤");
    await confirmDialog(p);
    // Back in the sheet, with the new name and emoji.
    await nowAndAfterReload(p, async () => {
      expect(new URL(p.url()).searchParams.get("dialog")).toBe("categories");
      expect(await text(p, '.sheet a.cat-chip[data-category="cat-music"]')).toBe("🎤 Gigs");
    });
    expect((await state(L.id)).categories.find((c: any) => c.id === "cat-music")).toMatchObject({ name: "Gigs", emoji: "🎤", removed: false });
    // The entry shows the new name at once.
    await p.goto(`/l/${L.id}/e/${old}`);
    expect(await p.locator("main", { hasText: "Gigs" }).count()).toBe(1);

    // Remove asks first, from the edit dialog.
    await p.goto(`/l/${L.id}?dialog=category-edit&cat=cat-music`);
    await openDialog(p, ".dialog a.category-remove", "category-remove");
    expect(await text(p, ".dialog-title")).toBe(en("category.remove.title", { name: "🎤 Gigs" }));
    await confirmDialog(p);
    await nowAndAfterReload(p, async () => {
      expect(new URL(p.url()).searchParams.get("dialog")).toBe("categories");
      expect(await p.locator(".sheet .cat-chip", { hasText: "Gigs" }).count()).toBe(0);
    });
    const st = await state(L.id);
    expect(st.categories.find((c: any) => c.id === "cat-music").removed).toBe(true);
    expect(st.entries.find((e: any) => e.id === old).category).toBe("cat-music");
    // A new entry can't pick it; the old one keeps it when edited.
    await p.goto(`/l/${L.id}/add`);
    expect(await p.locator(".category-chips label", { hasText: "Gigs" }).count()).toBe(0);
    await p.goto(`/l/${L.id}/e/${old}/edit`);
    expect(await p.locator(".category-chips label", { hasText: "Gigs" }).count()).toBe(1);
    await p.fill('input[name="title"]', "Concert tickets");
    await save(p);
    expect((await state(L.id)).entries.find((e: any) => e.id === old)).toMatchObject({ title: "Concert tickets", category: "cat-music" });
  });

  test("archive asks first; unarchive from the notice and from the menu", async () => {
    const L = await ledger("Archive me");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}`);
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    await openDialog(p, `.dropdown a.dropdown-item[href*="dialog=archive"]`, "archive");
    await confirmDialog(p);
    await nowAndAfterReload(p, async () => {
      expect(await text(p, "#tab-body .notice")).toContain(en("archived.notice"));
      expect(await p.locator(".fab, #empty-add").count()).toBe(0);
    });
    expect((await state(L.id)).archived).toBe(true);
    // Read-only: no rename in the menu.
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    expect(await p.locator(`.dropdown a.dropdown-item[href*="dialog=rename"]`).count()).toBe(0);
    await click(p, ".dropdown form button.dropdown-item");
    // Still no expenses: the empty state's button is back, not the FAB.
    await nowAndAfterReload(p, async () => expect(await p.locator("#empty-add").count()).toBe(1));
    expect((await state(L.id)).archived).toBe(false);

    await w.api(w.alex.token, "POST", `/api/ledgers/${L.id}/events`, { id: crypto.randomUUID(), type: "ledger.archived", data: {} });
    await p.goto("/");
    expect(await p.locator(`details.archived a[href="/l/${L.id}"]`).count()).toBe(1);
    await p.goto(`/l/${L.id}`);
    await click(p, `#tab-body .notice form[action="/l/${L.id}/unarchive"] button`);
    await nowAndAfterReload(p, async () => expect(await p.locator("#empty-add").count()).toBe(1));
    expect((await state(L.id)).archived).toBe(false);
  });

  test("the exports download from the menu", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    for (const ext of ["csv", "json"]) {
      await p.goto(`/l/${GROUP}?dialog=menu`);
      const [dl] = await Promise.all([p.waitForEvent("download"), p.click(`.dropdown a[href="/api/ledgers/${GROUP}/export.${ext}"]`)]);
      expect(dl.suggestedFilename()).toContain(ext);
    }
  });

  test("a one-on-one has no rename and no leave", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${DIRECT}?dialog=menu`);
    expect(await p.locator(`.dropdown a[href*="dialog=rename"]`).count()).toBe(0);
    await p.goto(`/l/${DIRECT}?dialog=rename`);
    expect(await p.locator(".dialog-layer").count()).toBe(0);
    await p.goto(`/l/${DIRECT}?tab=members`);
    expect(await p.locator("#add-member, a.member-menu").count()).toBe(0);
  });

  test("the more page is gone; its address shows the entries", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}?tab=more`);
    expect(await text(p, ".tabs .tab.active")).toBe(en("tab.entries"));
  });
});

describe("deleting a ledger", () => {
  const post = (token: string, id: string, type: string, data: object) => w.api(token, "POST", `/api/ledgers/${id}/events`, { id: crypto.randomUUID(), type, data });

  test("ask from the menu, see the open balances, then one 'keep it' ends it", async () => {
    const L = await ledger("Maybe delete");
    await entry(L.id, { title: "Pizza", amount: 4000, payers: [{ member: L.m[0], amount: 4000 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}?tab=stats`);
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    await openDialog(p, `.dropdown a.dropdown-item[href*="dialog=delete"]`, "delete");
    expect(await text(p, ".dialog-title")).toBe(en("delete.ask.title"));
    // Open balances show as a warning, with every name.
    expect(await text(p, ".delete-open-title")).toBe(en("delete.open"));
    expect(await p.locator(".delete-open li").allInnerTexts()).toEqual([
      en("delete.getsback", { name: "Alex", amount: eur(3000) }),
      en("delete.owes", { name: "Bea", amount: eur(1000) }),
      en("delete.owes", { name: "Chris", amount: eur(1000) }),
      en("delete.owes", { name: "Dana", amount: eur(1000) }),
    ]);
    await confirmDialog(p);
    // Back on the tab it was asked from, with the card on it.
    expect(new URL(p.url()).search).toBe("?tab=stats");
    await nowAndAfterReload(p, async () => {
      expect(await text(p, "#delete-request .delete-card-title")).toBe(en("delete.banner.you"));
      expect(await text(p, "#delete-request .delete-card-sub")).toBe(en("delete.banner.count", { n: 1, total: 4, names: "Bea, Chris and Dana" }));
      expect(await p.locator('#delete-request [data-delete="cancel"]').count()).toBe(1);
    });
    const st = await state(L.id);
    expect(st.delete_request).toMatchObject({ by: L.m[0], agreed: [L.m[0]], waiting: [L.m[1], L.m[2], L.m[3]] });
    // No second request from the menu while this one is open.
    await openDialog(p, ".top-actions a.icon-btn", "menu");
    expect(await p.locator(`.dropdown a[href*="dialog=delete"]`).count()).toBe(0);

    // Bea sees who asked, and keeps it.
    const bea = await w.open(w.bea.id);
    const b = bea.page;
    await b.goto(`/l/${L.id}?tab=members`);
    expect(await text(b, "#delete-request .delete-card-title")).toBe(en("delete.banner.other", { name: "Alex" }));
    expect(await b.locator('#delete-request [data-delete="agree"]').count()).toBe(1);
    await click(b, '#delete-request button[data-delete="keep"]');
    expect(new URL(b.url()).search).toBe("?tab=members");
    await nowAndAfterReload(b, async () => expect(await b.locator("#delete-request").count()).toBe(0));
    expect((await state(L.id)).delete_request).toBeNull();
    expect(bea.errors).toEqual([]);
    await bea.context.close();
    // Alex's open page follows.
    await p.reload();
    expect(await p.locator("#delete-request").count()).toBe(0);
  });

  test("the asker cancels; then everyone agrees, the last one in the browser, and it is gone", async () => {
    const L = await ledger("Gone soon");
    await post(w.bea.token, L.id, "ledger.delete_requested", { id: "req-1" });
    s = await w.open(w.bea.id);
    const p = s.page;
    await p.goto(`/l/${L.id}`);
    await click(p, '#delete-request button[data-delete="cancel"]');
    await nowAndAfterReload(p, async () => expect(await p.locator("#delete-request").count()).toBe(0));
    expect((await state(L.id)).delete_request).toBeNull();

    // Asked again by Bea; Chris and Dana agree on their phones, Alex last, here.
    await post(w.bea.token, L.id, "ledger.delete_requested", { id: "req-2" });
    for (const who of [w.chris, w.dana]) await post(who.token, L.id, "ledger.delete_confirmed", { id: "req-2" });
    // Bea keeps the ledger open in her browser meanwhile.
    const bea = s;
    await p.reload();
    expect(await text(p, "#delete-request .delete-card-title")).toBe(en("delete.banner.you"));
    s = await w.open(w.alex.id);
    const a = s.page;
    await a.goto(`/l/${L.id}`);
    expect(await text(a, "#delete-request .delete-card-sub")).toBe(en("delete.banner.count", { n: 3, total: 4, names: "Alex" }));
    await openDialog(a, '#delete-request a[data-delete="agree"]', "delete-agree");
    expect(await text(a, ".dialog-title")).toBe(en("delete.agree.title"));
    expect(await a.locator(".delete-open").count()).toBe(0);
    await confirmDialog(a);
    // Home, with what happened; the ledger is nowhere.
    expect(new URL(a.url()).pathname).toBe("/");
    expect((await flash(a)).ok).toBe(en("delete.done"));
    await nowAndAfterReload(a, async () => expect(await a.locator(`a[href="/l/${L.id}"]`).count()).toBe(0));
    await a.goto(`/l/${L.id}`);
    expect(await text(a, ".top-title")).toBe(en("error.notfound"));
    expect(await text(a, "main .empty-action")).toBe(en("error.home"));
    // Only that visit failed: the agreement itself led home without a 404.
    expect(s.errors.splice(0).filter((e) => !e.endsWith(`/l/${L.id}`))).toEqual([]);
    // Bea's open page went home on its own.
    await eventually(async () => expect(new URL(p.url()).pathname).toBe("/"));
    expect(await p.locator(`a[href="/l/${L.id}"]`).count()).toBe(0);
    expect(bea.errors).toEqual([]);
    await bea.context.close();
    for (const who of [w.alex, w.bea, w.chris, w.dana]) {
      expect(((await w.api(who.token, "GET", "/api/ledgers")) as any[]).some((l) => l.id === L.id)).toBe(false);
      await expect(w.api(who.token, "GET", `/api/ledgers/${L.id}`)).rejects.toThrow("404");
    }
    // The log keeps it, ending in the server's own ledger.deleted.
    const last = w.db.query("SELECT type, user FROM events WHERE ledger = ? ORDER BY seq DESC LIMIT 1").get(L.id) as any;
    expect(last).toEqual({ type: "ledger.deleted", user: "system" });
  });
});

describe("live", () => {
  test("another person's change shows on an open page, title included", async () => {
    const L = await ledger("Live one");
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${L.id}`);
    await p.waitForTimeout(500);
    await w.api(w.bea.token, "POST", `/api/ledgers/${L.id}/events`, { id: crypto.randomUUID(), type: "ledger.updated", data: { name: "Live two" } });
    await entry(L.id, { title: "Ice cream", amount: 800, payers: [{ member: L.m[1], amount: 800 }], split: { mode: "equal", parts: L.m.map((member) => ({ member, value: 1 })) } });
    await eventually(async () => expect(await text(p, "main a.list-item.entry .li-title")).toBe("Ice cream"));
    await eventually(async () => expect(await text(p, ".top-title")).toBe("Live two"));
    await eventually(async () => expect(await p.title()).toContain("Live two"));
  });
});


