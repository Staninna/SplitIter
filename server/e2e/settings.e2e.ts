// The profile page, as a normal user and as an admin: every control changes a value, then the
// page shows the new value right after the swap, again after a full reload, and the server has it.
// As in the app, the name, IBAN, username, password and any colour are rows or swatches that open a dialog.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { translator } from "../src/i18n";
import { palette, roles } from "../src/theme";
import { type Account, click, eventually, flash, PASSWORD, type Session, settle, startWorld, TEST_MS, text, type World } from "./harness";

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

/** Asserts the page shows `check` now, and again after a full reload. */
async function nowAndAfterReload(check: () => Promise<void>) {
  await check();
  await s.page.reload();
  await check();
}

/** Opens the dialog behind a row or link, and checks it is the one asked for. */
async function openDialog(p: Page, selector: string, dialog: string) {
  await click(p, selector);
  expect(new URL(p.url()).searchParams.get("dialog")).toBe(dialog);
  expect(await p.locator(".dialog-layer .dialog").count()).toBe(1);
}

/** Presses the dialog's confirming button. */
const confirmDialog = (p: Page) => click(p, ".dialog-actions button[type=submit]");

const sheet = (p: Page) => p.locator("#accent-css").evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).getAttribute("href")));
const swatch = (hex: string) => `.swatches input[name="accent"][value="${hex}"]`;
const checked = (p: Page) => p.locator('.swatches input[name="accent"]:checked').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

for (const who of ["a normal user", "an admin"] as const) {
  const acc = (): Account => (who === "an admin" ? w.alex : w.bea);
  const me = () => w.api(acc().token, "GET", "/api/me");
  const colour = () => w.api(acc().token, "GET", "/api/me/accent");
  const open = async (opts: { push?: boolean } = {}) => {
    s = await w.open(acc().id, opts);
    await s.page.goto("/me");
    return s.page;
  };

  describe(`profile, as ${who}`, () => {
    test("the hero shows the account, with Admin only for an admin", async () => {
      const p = await open();
      const u = await me();
      expect(await text(p, ".profile-hero .hero-name")).toBe(u.name);
      expect(await text(p, ".profile-hero .hero-email")).toBe(u.email);
      expect(await p.locator(".profile-hero .hero-chip", { hasText: en("admin.admin") }).count()).toBe(u.admin ? 1 : 0);
      expect(await p.locator('.top-actions a[href="/admin"]').count()).toBe(0);
    });

    test("the name: its row opens a dialog that saves it", async () => {
      const p = await open();
      const before = await me();
      await openDialog(p, "#row-name", "name");
      expect(await p.inputValue('.dialog input[name="name"]')).toBe(before.name);
      await p.fill('.dialog input[name="name"]', `${before.name} Kramer`);
      await confirmDialog(p);
      expect(new URL(p.url()).pathname).toBe("/me");
      expect(await p.locator(".dialog-layer").count()).toBe(0);
      expect((await flash(p)).ok).toBe(en("me.saved"));
      await nowAndAfterReload(async () => {
        expect(await text(p, "#row-name .li-sub")).toBe(`${before.name} Kramer`);
        expect(await text(p, ".profile-hero .hero-name")).toBe(`${before.name} Kramer`);
      });
      expect((await me()).name).toBe(`${before.name} Kramer`);
      expect((await me()).iban).toBe(before.iban);
      // The new name shows wherever the account shows.
      await click(p, ".top-bar .nav-icon");
      expect(await text(p, ".top-big-sub")).toBe(`${before.name} Kramer`);
      await w.api(acc().token, "PATCH", "/api/me", { name: before.name });
    });

    test("an empty name is refused in its dialog and stores nothing", async () => {
      const p = await open();
      const before = await me();
      await openDialog(p, "#row-name", "name");
      await p.fill('.dialog input[name="name"]', "   ");
      // The browser's own check would stop an empty field; three spaces get to the server.
      await confirmDialog(p);
      expect(await text(p, ".dialog .field.invalid .supporting")).toBe(en("me.name.invalid"));
      expect(await p.inputValue('.dialog input[name="name"]')).toBe("   ");
      expect((await me()).name).toBe(before.name);
      await p.reload();
      expect(await p.inputValue('.dialog input[name="name"]')).toBe(before.name);
    });

    test("the IBAN: saved tidy, refused when wrong, and cleared", async () => {
      const p = await open();
      const before = await me();
      await openDialog(p, "#row-iban", "iban");
      await p.fill('.dialog input[name="iban"]', "nl91 abna 0417 1643 00");
      await confirmDialog(p);
      expect((await flash(p)).ok).toBe(en("me.saved"));
      await nowAndAfterReload(async () => expect(await text(p, "#row-iban .li-sub")).toBe("NL91 ABNA 0417 1643 00"));
      expect((await me()).iban).toBe("NL91ABNA0417164300");
      expect((await me()).name).toBe(before.name);

      // A wrong one comes back in the dialog with what was typed, and nothing is stored.
      await openDialog(p, "#row-iban", "iban");
      await p.fill('.dialog input[name="iban"]', "NL00 FAKE 0000 0000 00");
      await confirmDialog(p);
      expect(await text(p, ".dialog .field.invalid .supporting")).toBe(en("me.iban.invalid"));
      expect(await p.inputValue('.dialog input[name="iban"]')).toBe("NL00 FAKE 0000 0000 00");
      expect((await me()).iban).toBe("NL91ABNA0417164300");
      // Cancel leaves the page as the server has it.
      await click(p, ".dialog-actions a.btn");
      expect(await p.locator(".dialog-layer").count()).toBe(0);
      expect(await text(p, "#row-iban .li-sub")).toBe("NL91 ABNA 0417 1643 00");

      // Clearing stores none, and the row says what an IBAN is for.
      await openDialog(p, "#row-iban", "iban");
      await p.fill('.dialog input[name="iban"]', "");
      await confirmDialog(p);
      await nowAndAfterReload(async () => expect(await text(p, "#row-iban .li-sub")).toBe(en("me.iban.hint")));
      expect((await me()).iban).toBeNull();
      await w.api(acc().token, "PATCH", "/api/me", { iban: before.iban });
    });

    test("the email shows as it is stored", async () => {
      const p = await open();
      expect(await text(p, "#row-email .li-sub")).toBe((await me()).email);
    });

    test("the username: its row opens a dialog that saves it, refuses a bad or taken one, and clears it", async () => {
      const p = await open();
      const alias = who === "an admin" ? "alex.k" : "bea_b";
      expect(await text(p, "#row-alias .li-sub")).toBe(en("alias.none"));
      await openDialog(p, "#row-alias", "alias");
      expect(await text(p, ".dialog .supporting")).toBe(en("alias.rule"));
      await p.fill('.dialog input[name="alias"]', alias.toUpperCase());
      await confirmDialog(p);
      expect(new URL(p.url()).pathname).toBe("/me");
      expect((await flash(p)).ok).toBe(en("me.saved"));
      // Stored in lower case, shown as stored.
      await nowAndAfterReload(async () => expect(await text(p, "#row-alias .li-sub")).toBe(alias));
      expect((await me()).alias).toBe(alias);

      // One that breaks the rules comes back in the dialog with what was typed; nothing changes.
      await openDialog(p, "#row-alias", "alias");
      expect(await p.inputValue('.dialog input[name="alias"]')).toBe(alias);
      await p.fill('.dialog input[name="alias"]', "no spaces");
      await confirmDialog(p);
      expect(await text(p, ".dialog .field.invalid .supporting")).toBe(en("alias.invalid"));
      expect(await p.inputValue('.dialog input[name="alias"]')).toBe("no spaces");
      expect((await me()).alias).toBe(alias);
      // Another account's is taken.
      const other = who === "an admin" ? w.bea : w.alex;
      await w.api(other.token, "PATCH", "/api/me", { alias: "taken.one" });
      await p.fill('.dialog input[name="alias"]', "Taken.One");
      await confirmDialog(p);
      expect(await text(p, ".dialog .field.invalid .supporting")).toBe(en("alias.taken"));
      expect((await me()).alias).toBe(alias);
      await w.api(other.token, "PATCH", "/api/me", { alias: null });

      // With an email to sign in with, the username may go.
      await click(p, ".dialog-actions a.btn");
      await openDialog(p, "#row-alias", "alias");
      await p.fill('.dialog input[name="alias"]', "");
      await confirmDialog(p);
      await nowAndAfterReload(async () => expect(await text(p, "#row-alias .li-sub")).toBe(en("alias.none")));
      expect((await me()).alias).toBeNull();
    });
  });

  describe(`colour, as ${who}`, () => {
    test("a preset applies, shows chosen and is stored; other pages follow", async () => {
      const p = await open();
      await settle(p, () => p.locator(swatch("00838f")).check({ force: true }));
      await nowAndAfterReload(async () => {
        expect(await checked(p)).toEqual(["00838f"]);
        expect(await sheet(p)).toEqual(["/theme/00838f.css"]);
      });
      expect(await colour()).toMatchObject({ mode: "seed", accent: "00838f" });
      await click(p, ".top-bar .nav-icon");
      expect(new URL(p.url()).pathname).toBe("/");
      expect(await sheet(p)).toEqual(["/theme/00838f.css"]);
      await w.api(acc().token, "PUT", "/api/me/accent", { accent: null });
    });

    test("Back shows the colour the server has, not a swatch picked earlier", async () => {
      const p = await open();
      await settle(p, () => p.locator(swatch("00838f")).check({ force: true }));
      await settle(p, () => p.locator(swatch("d81b60")).check({ force: true }));
      expect(await colour()).toMatchObject({ mode: "seed", accent: "d81b60" });
      await p.goBack();
      await eventually(async () => {
        expect(new URL(p.url()).pathname).toBe("/me");
        expect(await checked(p)).toEqual(["d81b60"]);
        expect(await sheet(p)).toEqual(["/theme/d81b60.css"]);
      });
      await w.api(acc().token, "PUT", "/api/me/accent", { accent: null });
    });

    test("any colour, from its dialog, applies, shows chosen and is stored", async () => {
      const p = await open();
      await openDialog(p, ".swatch.custom", "colour");
      await p.fill('.dialog input[name="custom"]', "123456");
      await confirmDialog(p);
      await nowAndAfterReload(async () => {
        expect(await checked(p)).toEqual([]);
        expect(await p.locator(".swatch.custom.chosen").count()).toBe(1);
        expect(await sheet(p)).toEqual(["/theme/123456.css"]);
      });
      expect(await colour()).toMatchObject({ mode: "seed", accent: "123456" });
      // The dialog opens on the stored colour.
      await openDialog(p, ".swatch.custom", "colour");
      expect(await p.inputValue('.dialog input[name="custom"]')).toBe("123456");
      await w.api(acc().token, "PUT", "/api/me/accent", { accent: null });
    });

    test("a colour that isn't one is refused in its dialog", async () => {
      const p = await open();
      await openDialog(p, ".swatch.custom", "colour");
      // Past the browser's pattern check, as a form without script would send it.
      await p.locator('.dialog input[name="custom"]').evaluate((e) => e.removeAttribute("pattern"));
      await p.fill('.dialog input[name="custom"]', "zzzzzz");
      await confirmDialog(p);
      expect(await text(p, ".dialog .hex-field.invalid .supporting")).toBe(en("me.colour.invalid"));
      expect(await p.inputValue('.dialog input[name="custom"]')).toBe("zzzzzz");
      expect(await colour()).toMatchObject({ mode: "default" });
    });

    test("the default preset is the default theme, and reset goes back to it", async () => {
      await w.api(acc().token, "PUT", "/api/me/accent", { accent: "d81b60" });
      const p = await open();
      expect(await checked(p)).toEqual(["d81b60"]);
      await settle(p, () => p.locator(swatch("")).check({ force: true }));
      await nowAndAfterReload(async () => {
        expect(await checked(p)).toEqual([""]);
        expect(await sheet(p)).toEqual([]);
        expect(await p.locator('.accent-form button[name="reset"]').count()).toBe(0);
      });
      expect(await colour()).toMatchObject({ mode: "default", accent: null });

      await w.api(acc().token, "PUT", "/api/me/accent", { accent: "ef6c00" });
      await p.reload();
      await click(p, '.accent-form button[name="reset"]');
      await nowAndAfterReload(async () => {
        expect(await checked(p)).toEqual([""]);
        expect(await sheet(p)).toEqual([]);
      });
      expect(await colour()).toMatchObject({ mode: "default" });
    });

    test("phone colours: none yet, then a phone's, switched away from and back to", async () => {
      const pick = (pal: Record<string, string>) => Object.fromEntries(Object.keys(roles).map((k) => [k, pal[k]]));
      const teal = { light: pick(palette("#00838f", false)), dark: pick(palette("#00838f", true)) };
      // No phone sent any yet: the swatch can't be picked, and the line under it says why.
      const p = await open();
      expect(await p.locator('.swatch.system.none input[value="system"]:disabled').count()).toBe(1);
      expect(await text(p, "#system-colours")).toBe(en("me.colour.phone.none"));
      expect((await colour()).phone).toBeNull();

      // The seeded device stands in for the phone. The account has no colour of its own yet, so
      // the first phone colours show.
      await w.api(acc().token, "PUT", "/api/me/accent/system", { ...teal, select: false });
      const device = (await w.api<any[]>(acc().token, "GET", "/api/me/devices")).find((d) => d.current)!.name;
      await p.reload();
      expect(await checked(p)).toEqual(["system"]);
      expect(await text(p, "#system-colours")).toBe(en("me.colour.phone.from", { device }));
      expect((await sheet(p))[0]).toStartWith("/theme/system.css?v=");
      expect(await p.locator(".swatch.system").evaluate((e) => getComputedStyle(e).getPropertyValue("--sw").trim())).toBe(teal.light.primary);

      // A preset switches away; the phone colours stay on offer.
      await settle(p, () => p.locator(swatch("7e57c2")).check({ force: true }));
      await nowAndAfterReload(async () => {
        expect(await checked(p)).toEqual(["7e57c2"]);
        expect(await sheet(p)).toEqual(["/theme/7e57c2.css"]);
        expect(await p.locator('.swatch.system input[value="system"]:disabled').count()).toBe(0);
        expect(await text(p, "#system-colours")).toBe(en("me.colour.phone.from", { device }));
      });
      expect(await colour()).toMatchObject({ mode: "seed", accent: "7e57c2", phone: { name: device, primary: teal.light.primary } });

      // A new wallpaper on the phone is stored, but doesn't take over.
      const purple = { light: pick(palette("#6a1b9a", false)), dark: pick(palette("#6a1b9a", true)) };
      await w.api(acc().token, "PUT", "/api/me/accent/system", { ...purple, select: false });
      await p.reload();
      expect(await checked(p)).toEqual(["7e57c2"]);
      expect(await colour()).toMatchObject({ mode: "seed", phone: { primary: purple.light.primary } });

      // And back to the phone colours from the website.
      await settle(p, () => p.locator(swatch("system")).check({ force: true }));
      await nowAndAfterReload(async () => {
        expect(await checked(p)).toEqual(["system"]);
        expect((await sheet(p))[0]).toStartWith("/theme/system.css?v=");
      });
      const back = await colour();
      expect(back).toMatchObject({ mode: "system", seed: "7e57c2", device: { name: device } });
      expect(back.light.primary).toBe(purple.light.primary);
      await w.api(acc().token, "PUT", "/api/me/accent", { accent: null });
    });
  });

  describe(`notifications, as ${who}`, () => {
    const subs = () => (w.db.query("SELECT COUNT(*) AS n FROM push_subs").get() as { n: number }).n;

    test("turning them on and off shows and stores it", async () => {
      const p = await open({ push: true });
      const btn = p.locator("#push-toggle");
      await eventually(async () => expect(await btn.isVisible()).toBe(true));
      expect((await btn.innerText()).trim()).toBe(en("me.push.turnon"));
      expect(await text(p, "#push-status")).toBe(en("me.notifications.off"));
      await btn.click();
      await eventually(async () => expect((await btn.innerText()).trim()).toBe(en("me.push.turnoff")));
      expect(await text(p, "#push-status")).toBe(en("me.notifications.on"));
      expect(await p.getAttribute("#push-card", "data-state")).toBe("on");
      await eventually(async () => expect(subs()).toBe(1));
      await p.reload();
      await eventually(async () => expect((await btn.innerText()).trim()).toBe(en("me.push.turnoff")));
      await btn.click();
      await eventually(async () => expect((await btn.innerText()).trim()).toBe(en("me.push.turnon")));
      await eventually(async () => expect(subs()).toBe(0));
      await p.reload();
      await eventually(async () => expect((await btn.innerText()).trim()).toBe(en("me.push.turnon")));
      expect(await p.getAttribute("#push-card", "data-state")).toBe("off");
    });

    test("a subscription the server lost shows as off, or is sent again", async () => {
      const p = await open({ push: true });
      const btn = p.locator("#push-toggle");
      await eventually(async () => expect(await btn.isVisible()).toBe(true));
      await btn.click();
      await eventually(async () => expect(subs()).toBe(1));
      // The push service said the endpoint is gone, so the server dropped it (push.ts does this on 410).
      await w.api(s.token, "POST", "/api/push/unsubscribe", { endpoint: await p.evaluate(() => localStorage.getItem("e2e-push-sub")) });
      expect(subs()).toBe(0);
      await p.reload();
      await eventually(async () => {
        // Either the page says it is off, or it put the subscription back on the server.
        expect((await btn.innerText()).trim() === en("me.push.turnon") || subs() === 1).toBe(true);
      });
      await w.api(s.token, "POST", "/api/push/unsubscribe", { endpoint: await p.evaluate(() => localStorage.getItem("e2e-push-sub")) });
    });
  });

  describe(`password and devices, as ${who}`, () => {
    test("change the password chosen at setup; a wrong current one is refused", async () => {
      const p = await open();
      const email = (await me()).email;
      // Every account has a password once setup is done, so the row changes it.
      await nowAndAfterReload(async () => expect(await text(p, "#row-password .li-title")).toBe(en("me.password.change")));
      expect((await me()).has_password).toBe(true);

      await openDialog(p, "#row-password", "password");
      await p.fill('.dialog input[name="current"]', "not-it-at-all");
      await p.fill('.dialog input[name="new"]', "second-password");
      await confirmDialog(p);
      expect((await flash(p)).err).toBe(en("me.password.wrong"));

      await openDialog(p, "#row-password", "password");
      await p.fill('.dialog input[name="current"]', PASSWORD);
      await p.fill('.dialog input[name="new"]', "second-password");
      await confirmDialog(p);
      expect((await flash(p)).ok).toBe(en("me.password.changed"));
      const r = await fetch(w.base + "/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": `e2e-login-${acc().id}` },
        body: JSON.stringify({ email, password: "second-password", device_name: "check" }),
      });
      expect(r.status).toBe(200);
      await w.api(acc().token, "POST", "/api/me/password", { current: "second-password", new: PASSWORD });
    });

    test("pair another device, then revoke it", async () => {
      const p = await open();
      await click(p, "#pair button");
      const link = await p.inputValue(".link-dialog .link-url");
      expect(link).toStartWith(w.base + "/invite/");
      // The link works in another browser.
      const other = await w.browser.newContext({ baseURL: w.base });
      const op = await other.newPage();
      await op.goto(link);
      await settle(op, () => op.locator('form[action^="/invite/"] button').click());
      expect(new URL(op.url()).pathname).toBe("/");
      await other.close();
      const devices = async () => (await w.api(acc().token, "GET", "/api/me/devices")) as any[];
      const paired = (await devices()).filter((d) => d.revoked_at === null).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];

      // Close the link dialog: the new device is in the list.
      await click(p, ".link-dialog .dialog-actions a.btn");
      const revoke = `a.device-btn[data-device="${paired.id}"]`;
      expect(await p.locator(revoke).count()).toBe(1);
      await openDialog(p, revoke, "revoke");
      expect(await text(p, ".dialog-title")).toBe(en("me.revoke.title", { name: paired.name }));
      await confirmDialog(p);
      await nowAndAfterReload(async () => expect(await p.locator(revoke).count()).toBe(0));
      expect((await devices()).find((d) => d.id === paired.id)?.revoked_at ?? "gone").not.toBeNull();
    });

    test("a device's row opens a dialog that renames it", async () => {
      const p = await open();
      // This browser's own device.
      const devices = async () => (await w.api(s.token, "GET", "/api/me/devices")) as any[];
      const mine = (await devices()).find((d) => d.current)!;
      await openDialog(p, `.devices-list a.row-link[href*="d=${mine.id}"]`, "device");
      expect(await text(p, ".dialog-title")).toBe(en("me.device.rename"));
      expect(await p.inputValue('.dialog input[name="name"]')).toBe(mine.name);
      // Empty is refused in the dialog, and nothing is stored.
      await p.fill('.dialog input[name="name"]', " ");
      await confirmDialog(p);
      expect(await text(p, ".dialog .supporting")).toBe(en("me.device.name.invalid"));
      expect((await devices()).find((d) => d.id === mine.id)!.name).toBe(mine.name);
      await p.fill('.dialog input[name="name"]', "Kitchen tablet");
      await confirmDialog(p);
      expect(await p.locator(".dialog-layer").count()).toBe(0);
      await nowAndAfterReload(async () => expect(await text(p, ".devices-list")).toContain(en("me.device.thisname", { name: "Kitchen tablet" })));
      expect((await devices()).find((d) => d.id === mine.id)!.name).toBe("Kitchen tablet");
    });

    test("the server address shows", async () => {
      const p = await open();
      expect(await text(p, ".server-url")).toBe(w.base);
    });
  });
}
