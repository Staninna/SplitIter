// The language, as a normal user and as an admin: English to Dutch, Dutch to English, and back to
// the browser's own. After each switch the whole page is in that language and the chosen row is
// the stored one: right after the switch, after a reload, on the next page and after going back,
// and the server has stored it. Signed-out pages follow the browser.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { type Locale, translator } from "../src/i18n";
import { type Account, click, eventually, flash, GROUP, PHONE, PHOTO_ENTRY, type Session, settle, startWorld, TEST_MS, text, untranslated, watch, type World } from "./harness";

setDefaultTimeout(TEST_MS);

let w: World;
let s: Session | null = null;

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});
afterEach(async () => {
  const errors = s?.errors.splice(0) ?? [];
  await s?.context.close();
  s = null;
  expect(errors).toEqual([]);
});

const chosen = (p: Page) =>
  p.locator('form[action="/me/language"] [role="radio"][aria-checked="true"]').evaluateAll((els) => els.map((e) => (e as HTMLButtonElement).value));

/** The profile page is wholly in `locale`, with `choice` as the one chosen language row. */
async function profileIn(p: Page, locale: Locale, choice: "" | Locale) {
  const t = translator(locale);
  expect(new URL(p.url()).pathname).toBe("/me");
  expect(await p.getAttribute("html", "lang")).toBe(locale);
  expect(await text(p, ".top-title")).toBe(t("me.profile"));
  expect(await p.title()).toBe(`${t("me.profile")} · ${t("app")}`);
  expect(await p.locator(".section-header", { hasText: t("me.language") }).count()).toBe(1);
  expect(await text(p, `form[action="/me/language"] [role="radio"][value=""] .li-title`)).toBe(t("me.language.browser"));
  expect(await chosen(p)).toEqual([choice]);
  expect(await untranslated(p, locale)).toBeNull();
}

/** Home, reached by the back arrow (a boosted link), is wholly in `locale` too. */
async function homeIn(p: Page, locale: Locale) {
  const t = translator(locale);
  await click(p, ".top-bar .nav-icon");
  expect(new URL(p.url()).pathname).toBe("/");
  expect(await p.getAttribute("html", "lang")).toBe(locale);
  expect(await p.locator(".section-header", { hasText: t("home.ledgers") }).count()).toBe(1);
  expect(await p.getAttribute(".fab", "title")).toBe(t("nav.newledger"));
  expect(await untranslated(p, locale)).toBeNull();
}

/** Presses a language row and checks the result everywhere it shows. */
async function pick(p: Page, a: Account, value: "" | Locale, shows: Locale) {
  const before = await w.api(a.token, "GET", "/api/me");
  await settle(p, () => p.locator(`form[action="/me/language"] button[value="${value}"]`).click());
  // Right after the switch, with the saved message in the new language.
  await profileIn(p, shows, value);
  expect((await flash(p)).ok).toBe(translator(shows)("me.saved"));
  // The language is stored, and only the language.
  const after = await w.api(a.token, "GET", "/api/me");
  expect(after.locale).toBe(value === "" ? null : value);
  expect({ name: after.name, iban: after.iban }).toEqual({ name: before.name, iban: before.iban });
  // After a reload.
  await p.reload();
  await profileIn(p, shows, value);
  // On another page, and back on the profile through a link.
  await homeIn(p, shows);
  await click(p, ".top-actions a.profile-btn");
  await profileIn(p, shows, value);
}

for (const who of ["a normal user", "an admin"] as const) {
  describe(`language, as ${who}`, () => {
    const account = () => (who === "an admin" ? w.alex : w.bea);

    test("English to Dutch, Dutch to English, then the browser's (an English browser)", async () => {
      const a = account();
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
      s = await w.open(a.id, { locale: "en-GB" });
      const p = s.page;
      await p.goto("/me");
      await profileIn(p, "en", "en");
      // Following the browser is "Automatic", as in the app.
      expect(await text(p, '.language-list button[value=""] .li-title')).toBe("Automatic");
      await pick(p, a, "nl", "nl");
      expect(await text(p, '.language-list button[value=""] .li-title')).toBe("Automatisch");
      await pick(p, a, "en", "en");
      await pick(p, a, "", "en");
    });

    test("the browser's language in a Dutch browser, and away from it", async () => {
      const a = account();
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
      s = await w.open(a.id, { locale: "nl-NL" });
      const p = s.page;
      await p.goto("/me");
      await profileIn(p, "en", "en");
      await pick(p, a, "", "nl");
      await pick(p, a, "en", "en");
      await pick(p, a, "nl", "nl");
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
    });

    test("a change made elsewhere shows on the next page, head included", async () => {
      const a = account();
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
      s = await w.open(a.id, { locale: "en-GB" });
      const p = s.page;
      await p.goto("/");
      // The app (or another tab) switches to Dutch while this page is open.
      await w.api(a.token, "PATCH", "/api/me", { locale: "nl" });
      await click(p, ".top-actions a.profile-btn");
      await profileIn(p, "nl", "nl");
      await homeIn(p, "nl");
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
    });

    test("Back after a switch shows the new language, not the page as it was", async () => {
      const a = account();
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
      s = await w.open(a.id, { locale: "en-GB" });
      const p = s.page;
      await p.goto("/");
      await click(p, ".top-actions a.profile-btn");
      await settle(p, () => p.locator('form[action="/me/language"] button[value="nl"]').click());
      await profileIn(p, "nl", "nl");
      await p.goBack();
      await eventually(async () => {
        expect(new URL(p.url()).pathname).toBe("/me");
        expect(await p.getAttribute("html", "lang")).toBe("nl");
        expect(await untranslated(p, "nl")).toBeNull();
      });
      await profileIn(p, "nl", "nl");
      await w.api(a.token, "PATCH", "/api/me", { locale: "en" });
    });
  });
}

describe("signed out", () => {
  for (const [browser, locale] of [["nl-NL", "nl"], ["en-GB", "en"]] as const) {
    test(`the sign-in page follows a ${browser} browser`, async () => {
      const t = translator(locale);
      const context = await w.browser.newContext({ ...PHONE, locale: browser, baseURL: w.base });
      const p = await context.newPage();
      const errors = watch(p);
      await p.goto("/login");
      expect(await p.getAttribute("html", "lang")).toBe(locale);
      expect(await text(p, ".welcome-text")).toBe(t("welcome.text"));
      expect(await p.title()).toBe(`${t("login.title")} · ${t("app")}`);
      expect(await untranslated(p, locale)).toBeNull();
      await context.close();
      expect(errors).toEqual([]);
    });
  }

  test("signing out of a Dutch account leaves the sign-in page in the browser's language", async () => {
    await w.api(w.bea.token, "PATCH", "/api/me", { locale: "nl" });
    s = await w.open(w.bea.id, { locale: "en-GB" });
    const p = s.page;
    await p.goto("/me?dialog=signout");
    expect(await p.getAttribute("html", "lang")).toBe("nl");
    await settle(p, () => p.locator(".dialog-actions button[type=submit]").click());
    expect(new URL(p.url()).pathname).toBe("/login");
    expect(await p.getAttribute("html", "lang")).toBe("en");
    expect(await untranslated(p, "en")).toBeNull();
    await w.api(w.bea.token, "PATCH", "/api/me", { locale: "en" });
  });
});

describe("amounts", () => {
  test("a Dutch form writes amounts with a comma, as the app does", async () => {
    await w.api(w.bea.token, "PATCH", "/api/me", { locale: "nl" });
    s = await w.open(w.bea.id);
    const p = s.page;
    // Dinner at the hut: 132.50 euro.
    await p.goto(`/l/${GROUP}/e/${PHOTO_ENTRY}/edit`);
    expect(await p.inputValue('#entry-form input[name="amount"]')).toBe("132,50");
    await w.api(w.bea.token, "PATCH", "/api/me", { locale: "en" });
  });
});
