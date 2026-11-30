// Signing in and out: the welcome page's two modes, pairing by pasted link and by opened link,
// an email or username and password, finishing setup on a new account, and signing out.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { BrowserContext, Page } from "playwright-core";
import { translator } from "../src/i18n";
import { click, DESKTOP, flash, PASSWORD, PHONE, startWorld, TEST_MS, text, watch, type World } from "./harness";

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

// Each browser from an address of its own, so the per-address sign-in limit never trips the suite.
let ip = 0;
const address = () => ({ "cf-connecting-ip": `e2e-auth-${++ip}` });

/** A signed-out phone. */
async function fresh() {
  ctx = await w.browser.newContext({ ...PHONE, locale: "en-GB", baseURL: w.base, extraHTTPHeaders: address() });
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
      ctx = await w.browser.newContext({ ...(width === 412 ? PHONE : DESKTOP), colorScheme: scheme, locale: "en-GB", baseURL: w.base, extraHTTPHeaders: address() });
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
      for (const name of ["login", "password"]) await clear(name, "empty");
      await p.focus('input[name="login"]');
      await clear("login", "focused");
      await p.fill('input[name="login"]', "stan");
      await clear("login", "filled and focused");
      await p.fill('input[name="password"]', "secret-password");
      await clear("login", "filled");
      await clear("password", "filled and focused");
      // Refused: the password field turns red and keeps its inset.
      await p.click('form[action="/login"] button');
      await p.waitForSelector("label.field.invalid");
      await clear("login", "refused");
      await clear("password", "refused");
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
    expect(await text(p, ".welcome-title")).toBe(en("invite.device.title", { name: "Bea" }));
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

/** Signs in on the password tab; `as` is an email or a username. */
async function signIn(as: string, password: string) {
  await p.goto("/login");
  await p.click("label.mode-email");
  await p.fill('input[name="login"]', as);
  await p.fill('input[name="password"]', password);
  await click(p, 'form[action="/login"] button');
}

describe("email or username, and password", () => {
  test("one field takes either; the label says so and the app's server field shows this site", async () => {
    await fresh();
    await p.goto("/login?mode=email");
    expect(await text(p, 'label.field:has(input[name="login"]) > span')).toBe(en("login.name"));
    expect(await p.inputValue('form[action="/login"] input[readonly]')).toBe(new URL(w.base).origin);
    // The server field is only shown: it sends nothing.
    expect(await p.locator('form[action="/login"] input[readonly][name]').count()).toBe(0);
  });

  test("a wrong password keeps what was typed and says why under the password", async () => {
    await fresh();
    await signIn("bea@example.org", "wrong-password");
    expect(await p.isVisible('form[action="/login"]')).toBe(true);
    expect(await p.inputValue('input[name="login"]')).toBe("bea@example.org");
    expect(await p.inputValue('input[name="password"]')).toBe("");
    expect(await text(p, 'label.field.invalid:has(input[name="password"]) .supporting')).toBe(en("login.wrong"));
    expect((await flash(p)).err).toBeNull();
    // Typing the right password now signs in, without typing the email again.
    await p.fill('input[name="password"]', PASSWORD);
    await click(p, 'form[action="/login"] button');
    expect(new URL(p.url()).pathname).toBe("/");
    expect(await text(p, ".top-big-sub")).toBe("Bea");
  });

  test("a username signs in, in any case", async () => {
    await w.api(w.bea.token, "PATCH", "/api/me", { alias: "bea.b" });
    await fresh();
    await signIn("bea.x", PASSWORD);
    expect(await p.inputValue('input[name="login"]')).toBe("bea.x");
    await p.fill('input[name="login"]', "Bea.B");
    await p.fill('input[name="password"]', PASSWORD);
    await click(p, 'form[action="/login"] button');
    expect(new URL(p.url()).pathname).toBe("/");
    expect(await text(p, ".top-big-sub")).toBe("Bea");
    await w.api(w.bea.token, "PATCH", "/api/me", { alias: null });
  });
});

describe("setup", () => {
  test("a new account finishes setup before anything else, then signs in with its username", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Femke" });
    const id = made.user.id;
    await fresh();
    await p.goto(made.invite_url);
    await click(p, 'form[action^="/invite/"] button');
    expect(new URL(p.url()).pathname).toBe("/setup");
    expect(await text(p, ".welcome-title")).toBe(en("setup.title"));
    expect(await text(p, ".welcome-text")).toBe(en("setup.text", { name: "Femke" }));
    // Every page leads here until setup is done.
    for (const path of ["/", "/me", "/new", "/l/pixel-ski-trip"]) {
      await p.goto(path);
      expect(new URL(p.url()).pathname).toBe("/setup");
    }

    // Neither an email nor a username: refused, with the reason under the username.
    await p.fill('input[name="password"]', "femkes-password");
    await click(p, 'form[action="/setup"] button');
    expect(await text(p, 'label.field.invalid:has(input[name="alias"]) .supporting')).toBe(en("setup.needname"));
    // A username that breaks the rules keeps what was typed.
    await p.fill('input[name="email"]', "femke@example.org");
    await p.fill('input[name="alias"]', "f");
    await p.fill('input[name="password"]', "femkes-password");
    await click(p, 'form[action="/setup"] button');
    expect(await text(p, 'label.field.invalid:has(input[name="alias"]) .supporting')).toBe(en("alias.invalid"));
    expect(await p.inputValue('input[name="email"]')).toBe("femke@example.org");
    expect(await p.inputValue('input[name="alias"]')).toBe("f");
    // A taken email, under the email.
    await p.fill('input[name="email"]', "bea@example.org");
    await p.fill('input[name="alias"]', "femke");
    await p.fill('input[name="password"]', "femkes-password");
    await click(p, 'form[action="/setup"] button');
    expect(await text(p, 'label.field.invalid:has(input[name="email"]) .supporting')).toBe(en("admin.email.taken"));
    expect((await w.api(w.alex.token, "GET", "/api/admin/users")).find((u: any) => u.id === id)).toMatchObject({ email: null, alias: null, has_password: false });

    // A username alone is enough.
    await p.fill('input[name="email"]', "");
    await p.fill('input[name="alias"]', "Femke");
    await p.fill('input[name="password"]', "femkes-password");
    await click(p, 'form[action="/setup"] button');
    // Someone new sees the first-run tour first; Skip leads home.
    expect(new URL(p.url()).pathname).toBe("/tour");
    await click(p, "#tour-skip");
    expect(new URL(p.url()).pathname).toBe("/");
    expect(await text(p, ".top-big-sub")).toBe("Femke");
    expect((await w.api(w.alex.token, "GET", "/api/admin/users")).find((u: any) => u.id === id)).toMatchObject({ email: null, alias: "femke", has_password: true });
    await p.goto("/setup");
    expect(new URL(p.url()).pathname).toBe("/");

    // Signed out, the username and the password sign in again.
    await ctx!.close();
    await fresh();
    await signIn("femke", "femkes-password");
    expect(new URL(p.url()).pathname).toBe("/");
    expect(await text(p, ".top-big-sub")).toBe("Femke");
  });

  test("an email an admin set shows read-only, and Sign out leaves", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Gijs", email: "gijs@example.org" });
    await fresh();
    await p.goto(made.invite_url);
    await click(p, 'form[action^="/invite/"] button');
    expect(new URL(p.url()).pathname).toBe("/setup");
    expect(await p.inputValue('form[action="/setup"] input[type="email"]')).toBe("gijs@example.org");
    expect(await p.getAttribute('form[action="/setup"] input[type="email"]', "readonly")).not.toBeNull();
    expect(await text(p, 'label.field:has(input[name="alias"]) > span')).toBe(en("alias"));
    await click(p, 'form[action="/logout"] button');
    expect(new URL(p.url()).pathname).toBe("/login");
    expect(await signedIn()).toBe(false);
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
