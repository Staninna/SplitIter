// Inviting someone new, as the app has it: the admin makes an account and gets its invite, which
// stays on the person's page until they join; the join page in another browser; Send invite in
// either language; cancelling and making a new one; and the status each person shows. Every change
// shows right after the swap, after a reload, and in what the server stored.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { BrowserContext, Page } from "playwright-core";
import { translator } from "../src/i18n";
import { click, flash, layoutProblems, PHONE, type Session, settle, startWorld, TEST_MS, text, watch, type World } from "./harness";

setDefaultTimeout(TEST_MS);
const en = translator("en");
const nl = translator("nl");

let w: World;
let s: Session;
const others: { ctx: BrowserContext; errors: string[] }[] = [];

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});
afterEach(async () => {
  const errors = [...(s?.errors.splice(0) ?? []), ...others.flatMap((o) => o.errors.splice(0))];
  await s?.context.close();
  for (const o of others.splice(0)) await o.ctx.close();
  expect(errors).toEqual([]);
});

const users = async () => (await w.api(w.alex.token, "GET", "/api/admin/users")) as any[];
const user = async (id: string) => (await users()).find((u) => u.id === id);

async function nowAndAfterReload(p: Page, check: () => Promise<void>) {
  await check();
  await p.reload();
  await check();
}

/** A signed-out phone of its own, from an address of its own. */
async function stranger(): Promise<Page> {
  const ctx = await w.browser.newContext({ ...PHONE, locale: "en-GB", baseURL: w.base, extraHTTPHeaders: { "cf-connecting-ip": `e2e-invite-${others.length}-${Date.now()}` } });
  const page = await ctx.newPage();
  others.push({ ctx, errors: watch(page) });
  return page;
}

/** Makes an account through the new-account dialog; returns its ID. The page ends on its invite. */
async function makeAccount(p: Page, name: string): Promise<string> {
  await p.goto("/admin?dialog=new");
  await p.fill('.dialog input[name="name"]', name);
  await click(p, ".dialog-actions button[type=submit]");
  const id = new URL(p.url()).pathname.split("/").pop()!;
  expect(new URL(p.url()).pathname).toBe(`/admin/u/${id}`);
  return id;
}

describe("inviting someone new", () => {
  test("a new account's invite opens on their page, and is the same link after a reload and on the server", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    const id = await makeAccount(p, "Roos");
    const shown = async () => p.inputValue(".link-dialog .link-url");
    expect(await text(p, ".link-dialog .dialog-title")).toBe(en("invite.for", { name: "Roos" }));
    const link = await shown();
    expect(link).toStartWith(w.base + "/invite/");
    await nowAndAfterReload(p, async () => expect(await shown()).toBe(link));
    expect((await user(id)).invite.url).toBe(link);

    // Closed and opened again from the page: still the same link, no new one made.
    await click(p, ".link-dialog .dialog-actions a.btn");
    await nowAndAfterReload(p, async () => {
      expect(await text(p, ".invite-card .card-text")).toBe(en("invite.pending", { name: "Roos" }));
      expect(await text(p, ".invite-card .card-help")).toContain("Alex");
    });
    await click(p, "#invite-show");
    expect(await shown()).toBe(link);

    // In the list, Roos is invited and comes before the people who joined.
    await p.goto("/admin");
    await nowAndAfterReload(p, async () => {
      expect(await text(p, `#status-${id}`)).toBe(en("status.invited"));
      const ids = await p.locator(".list .user-row").evaluateAll((rows) => rows.map((r) => r.id));
      expect(ids.indexOf(`user-${id}`)).toBeLessThan(ids.indexOf(`user-${w.alex.id}`));
    });
    expect((await user(id)).status).toBe("invited");
    expect(await layoutProblems(p)).toEqual([]);
  });

  test("Roos opens the link: the join page, then the browser, then setup; she is listed as joined", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    const id = await makeAccount(p, "Sanne");
    const link = await p.inputValue(".link-dialog .link-url");

    const r = await stranger();
    await r.goto(link);
    expect(await text(r, ".welcome-title")).toBe(en("invite.title", { admin: "Alex" }));
    expect(await text(r, ".welcome-text")).toBe(en("invite.text", { name: "Sanne" }));
    expect(await r.getAttribute('a[href="/android"]', "href")).toBe("/android");
    expect(await layoutProblems(r)).toEqual([]);
    // Looking uses nothing.
    expect((await user(id)).devices).toHaveLength(0);
    await click(r, 'form[action^="/invite/"] button');
    expect(new URL(r.url()).pathname).toBe("/setup");
    // Until she has joined, the link still works, for the app on her phone.
    expect((await user(id)).invite.url).toBe(link);
    await r.fill('input[name="alias"]', "sanne");
    await r.fill('input[name="password"]', "sannes-password");
    await click(r, 'form[action="/setup"] button');
    // Someone new sees the first-run tour on their first home page.
    expect(new URL(r.url()).pathname).toBe("/tour");

    // Joined: the invite is gone, here and on the server, and the link is dead.
    await p.goto(`/admin/u/${id}`);
    await nowAndAfterReload(p, async () => expect(await p.locator(".invite-card").count()).toBe(0));
    expect(await user(id)).toMatchObject({ status: "joined", invite: null });
    await p.goto("/admin");
    expect(await text(p, `#status-${id}`)).toStartWith(en("status.joined", { when: "" }).trimEnd());
    const late = await stranger();
    await late.goto(link);
    expect(await text(late, ".notice.error")).toBe(en("pair.invalid"));
  });

  test("Send invite: the message in the language picked, through the share sheet or copied", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    const id = await makeAccount(p, "Tom");
    const link = await p.inputValue(".link-dialog .link-url");
    await click(p, "#link-send");
    expect(new URL(p.url()).searchParams.get("dialog")).toBe("send");
    const message = () => p.inputValue(".send-dialog .invite-message");
    // The admin's own language to start with.
    expect(await message()).toBe(en("invite.message", { name: "Tom", admin: "Alex", url: link }));
    await click(p, '.send-language a[lang="nl"]');
    await nowAndAfterReload(p, async () => expect(await message()).toBe(nl("invite.message", { name: "Tom", admin: "Alex", url: link })));
    expect(await layoutProblems(p)).toEqual([]);

    // A browser with a share sheet gets the message to send.
    await p.evaluate(() => {
      (window as any).shared = null;
      (navigator as any).share = async (d: unknown) => ((window as any).shared = d);
    });
    await p.click("#send-button");
    expect(await p.evaluate(() => (window as any).shared)).toEqual({ text: nl("invite.message", { name: "Tom", admin: "Alex", url: link }) });

    // One without copies it.
    await s.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: w.base });
    await p.evaluate(() => delete (navigator as any).share);
    await p.click("#send-button");
    await p.waitForSelector("#snackbar.show, #snackbar:not(:empty)");
    expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(nl("invite.message", { name: "Tom", admin: "Alex", url: link }));
    expect((await user(id)).invite.url).toBe(link);
  });

  test("cancel an invite: the link stops working, and a new one can be made", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    const id = await makeAccount(p, "Uma");
    const old = await p.inputValue(".link-dialog .link-url");
    await click(p, ".link-dialog .dialog-actions a.btn");
    await click(p, "#invite-cancel");
    expect(await text(p, ".dialog-title")).toBe(en("invite.cancel.title", { name: "Uma" }));
    await click(p, ".dialog-actions button[type=submit]");
    expect((await flash(p)).ok).toBe(en("invite.cancelled"));
    await nowAndAfterReload(p, async () => expect(await text(p, ".invite-card .card-text")).toBe(en("invite.none", { name: "Uma" })));
    expect(await user(id)).toMatchObject({ status: "invited", invite: null });
    const r = await stranger();
    await r.goto(old);
    expect(await text(r, ".notice.error")).toBe(en("pair.invalid"));

    await click(p, "#invite-make");
    const fresh = await p.inputValue(".link-dialog .link-url");
    expect(fresh).not.toBe(old);
    expect((await user(id)).invite.url).toBe(fresh);
    await r.goto(fresh);
    expect(await text(r, ".welcome-title")).toBe(en("invite.title", { admin: "Alex" }));
  });

  test("someone who joined gets a device link for one more device, not an invite", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/admin/u/${w.bea.id}`);
    expect(await p.locator(".invite-card").count()).toBe(0);
    await settle(p, () => p.locator('form:has(input[name="action"][value="invite"]) button').click());
    expect(await text(p, ".link-dialog .dialog-text")).toBe(en("admin.link.help", { name: "Bea" }));
    const link = await p.inputValue(".link-dialog .link-url");
    const r = await stranger();
    await r.goto(link);
    expect(await text(r, ".welcome-title")).toBe(en("invite.device.title", { name: "Bea" }));
    await click(r, 'form[action^="/invite/"] button');
    expect(new URL(r.url()).pathname).toBe("/");
    // Used once, it is gone.
    const again = await stranger();
    await again.goto(link);
    expect(await text(again, ".notice.error")).toBe(en("pair.invalid"));
  });
});
