// Signing in and out: the welcome page's two modes, pairing by pasted link and by opened link,
// email and password, and signing out.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { BrowserContext, Page } from "playwright-core";
import { translator } from "../src/i18n";
import { click, DESKTOP, flash, PHONE, startWorld, TEST_MS, text, watch, type World } from "./harness";

setDefaultTimeout(TEST_MS);
const en = translator("en");

let w: World;
let ctx: BrowserContext | null = null;
let p: Page;
let errors: string[] = [];

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});
afterEach(async () => {
  const e = errors.splice(0);
  await ctx?.close();
  ctx = null;
  expect(e).toEqual([]);
});

/** A signed-out phone. */
async function fresh() {
  ctx = await w.browser.newContext({ ...PHONE, locale: "en-GB", baseURL: w.base });
  p = await ctx.newPage();
  errors = watch(p);
  return p;
}

const pairLink = async (id: string) => (await w.api<{ invite_url: string }>(w.alex.token, "POST", `/api/admin/users/${id}/invite`)).invite_url;
const signedIn = async () => (await ctx!.cookies()).some((c) => c.name === "splititer");

describe("signed out", () => {
  test("every page leads to sign-in", async () => {
    await fresh();
    for (const path of ["/", "/me", "/admin", "/new", "/l/pixel-ski-trip"]) {
      await p.goto(path);
      expect(new URL(p.url()).pathname).toBe("/login");
    }
  });

  test("the two ways in switch", async () => {
    await fresh();
    await p.goto("/login");
    expect(await p.isVisible('form[action="/pair"]')).toBe(true);
    expect(await p.isVisible('form[action="/login"]')).toBe(false);
    await p.click("label.mode-email");
    expect(await p.isVisible('form[action="/login"]')).toBe(true);
    expect(await p.isVisible('form[action="/pair"]')).toBe(false);
    await p.click("label.mode-link");
    expect(await p.isVisible('form[action="/pair"]')).toBe(true);
  });
});

describe("fields with a leading icon", () => {
  // The typed text starts after the icon in every state: empty, focused, filled and refused, in
  // light and dark, on a phone and on a desktop.
  for (const [width, scheme] of [[412, "light"], [412, "dark"], [1280, "light"], [1280, "dark"]] as const) {
    test(`the text clears the icon at ${width} px, ${scheme}`, async () => {
      ctx = await w.browser.newContext({ ...(width === 412 ? PHONE : DESKTOP), colorScheme: scheme, locale: "en-GB", baseURL: w.base });
      p = await ctx.newPage();
      errors = watch(p);
      await p.goto("/login?mode=email");
      const clear = async (name: string, state: string) => {
        const gap = await p.locator(`label.field.with-icon:has(input[name="${name}"])`).evaluate((label) => {
          const input = label.querySelector("input")!;
          const icon = label.querySelector(".icon")!.getBoundingClientRect();
          const textStart = input.getBoundingClientRect().left + parseFloat(getComputedStyle(input).paddingLeft);
          return textStart - icon.right;
        });
        expect({ name, state, clear: gap >= 4 }).toEqual({ name, state, clear: true });
      };
      for (const name of ["email", "password"]) await clear(name, "empty");
      await p.focus('input[name="email"]');
      await clear("email", "focused");
      await p.fill('input[name="email"]', "stan");
      await clear("email", "filled and focused");
      await p.fill('input[name="password"]', "secret-password");
      await clear("email", "filled");
      await clear("password", "filled and focused");
    });
  }
});

describe("pairing", () => {
  test("a pasted link, then the button, signs in", async () => {
    await fresh();
    const link = await pairLink(w.bea.id);
    await p.goto("/login");
    await p.fill('form[action="/pair"] input[name="link"]', `here you go: ${link} `);
    await click(p, 'form[action="/pair"] button');
    expect(new URL(p.url()).pathname).toStartWith("/invite/");
    expect(await text(p, ".welcome-text")).toBe(en("pair.text", { name: "Bea" }));
    // Looking at the page doesn't use the link up.
    expect(await signedIn()).toBe(false);
    await click(p, 'form[action^="/invite/"] button');
    expect(new URL(p.url()).pathname).toBe("/");
    expect((await flash(p)).ok).toBe(en("pair.done"));
    expect(await text(p, ".top-big-sub")).toBe("Bea");
    expect(await signedIn()).toBe(true);
    // The link works once.
    await p.goto(new URL(link).pathname);
    expect(await text(p, ".notice.error")).toBe(en("pair.invalid"));
  });

  test("something that isn't a link says so", async () => {
    await fresh();
    await p.goto("/login");
    await p.fill('form[action="/pair"] input[name="link"]', "https://example.org/nope");
    await click(p, 'form[action="/pair"] button');
    expect((await flash(p)).err).toBe(en("welcome.badlink"));
    expect(new URL(p.url()).pathname).toBe("/login");
  });
});

describe("email and password", () => {
  // The sign-in page belongs to the login work on its own branch; this checks it as it is.
  test("a wrong password says so; the right one signs in", async () => {
    await w.api(w.bea.token, "POST", "/api/me/password", { new: "bea-password-1" });
    await fresh();
    await p.goto("/login");
    await p.click("label.mode-email");
    await p.fill('input[name="email"]', "bea@example.org");
    await p.fill('input[name="password"]', "wrong-password");
    await click(p, 'form[action="/login"] button');
    expect((await flash(p)).err).toBe(en("login.wrong"));
    expect(await p.isVisible('form[action="/login"]')).toBe(true);
    await p.fill('input[name="email"]', "bea@example.org");
    await p.fill('input[name="password"]', "bea-password-1");
    await click(p, 'form[action="/login"] button');
    expect(new URL(p.url()).pathname).toBe("/");
    expect(await text(p, ".top-big-sub")).toBe("Bea");
  });
});

describe("signing out", () => {
  test("sign out here ends this device only", async () => {
    await fresh();
    const link = await pairLink(w.bea.id);
    await p.goto(link);
    await click(p, 'form[action^="/invite/"] button');
    const devices = async () => (await w.api(w.bea.token, "GET", "/api/me/devices")) as any[];
    const mine = (await devices()).filter((d) => !d.revoked_at).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    await p.goto("/me");
    const row = p.locator(".devices-list .list-item", { has: p.locator('a.device-btn[href*="dialog=signout"]') });
    expect(await text(p, ".devices-list .list-item:has(a.device-btn[href*='dialog=signout']) .li-title")).toBe(en("me.device.thisname", { name: mine.name }));
    expect(await row.count()).toBe(1);
    // Signing out asks first, as in the app.
    await click(p, 'a.device-btn[href*="dialog=signout"]');
    expect(await text(p, ".dialog-title")).toBe(en("me.signout.title", { name: mine.name }));
    await click(p, ".dialog-actions button[type=submit]");
    expect(new URL(p.url()).pathname).toBe("/login");
    expect(await signedIn()).toBe(false);
    await p.goto("/");
    expect(new URL(p.url()).pathname).toBe("/login");
    // Signed-out devices drop off the list.
    expect((await devices()).some((d) => d.id === mine.id && !d.revoked_at)).toBe(false);
    // The seeded device still works.
    expect((await w.api(w.bea.token, "GET", "/api/me")).name).toBe("Bea");
  });
});
