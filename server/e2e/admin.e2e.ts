// Admin, as the app has it: the accounts page (accounts, groups, the new account and new group
// dialogs), an account's page (name, email, username, admin, disabled, groups, links, devices) and a group's
// page (name, people, delete), and what groups mean for who sees whom. Every change shows right
// after the swap, after a reload, and in what the server stored.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { translator } from "../src/i18n";
import { click, eventually, flash, type Session, settle, startWorld, TEST_MS, text, type World } from "./harness";

setDefaultTimeout(TEST_MS);
const en = translator("en");

let w: World;
let s: Session;
const extra: Session[] = [];

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});
afterEach(async () => {
  const errors = [...(s?.errors.splice(0) ?? []), ...extra.flatMap((x) => x.errors.splice(0))];
  await s?.context.close();
  for (const x of extra.splice(0)) await x.context.close();
  expect(errors).toEqual([]);
});

const users = async () => (await w.api(w.alex.token, "GET", "/api/admin/users")) as any[];
const user = async (id: string) => (await users()).find((u) => u.id === id);
const groups = async () => (await w.api(w.alex.token, "GET", "/api/admin/groups")) as any[];

async function nowAndAfterReload(p: Page, check: () => Promise<void>) {
  await check();
  await p.reload();
  await check();
}

/** Opens an account's page from the accounts list, as tapping its row does. */
async function openAccount(p: Page, id: string) {
  await p.goto("/admin");
  await click(p, `#user-${id}`);
  expect(new URL(p.url()).pathname).toBe(`/admin/u/${id}`);
}

/** Opens the dialog behind a link, and checks it is the one asked for. */
async function openDialog(p: Page, selector: string, dialog: string) {
  await click(p, selector);
  expect(new URL(p.url()).searchParams.get("dialog")).toBe(dialog);
  expect(await p.locator(".dialog-layer .dialog").count()).toBe(1);
}

const confirmDialog = (p: Page) => click(p, ".dialog-actions button[type=submit]");
const pill = (p: Page, id: string, label: string) => p.locator(`#user-${id} .tag-pill`, { hasText: label });
const field = (action: string, name: string) => `form:has(input[name="action"][value="${action}"]) input[name="${name}"]`;
const save = (action: string) => `form:has(input[name="action"][value="${action}"]) button[type=submit]`;
/** Presses Save past the page's own check, which keeps it off for a blank or unchanged field, as the app does. */
async function forceSave(p: Page, action: string) {
  await p.locator(save(action)).evaluate((b) => ((b as HTMLButtonElement).disabled = false));
  await click(p, save(action));
}

describe("access", () => {
  test("a non-admin gets no admin page and no button to it", async () => {
    s = await w.open(w.bea.id);
    const p = s.page;
    await p.goto("/");
    expect(await p.locator('a[href="/admin"]').count()).toBe(0);
    for (const path of ["/admin", `/admin/u/${w.alex.id}`, "/admin/g/nope"]) {
      const r = await p.request.get(path);
      expect(r.status()).toBe(403);
      // The site's own page says so, its apostrophe written as HTML writes it.
      expect((await r.text()).replaceAll("&#39;", "'")).toContain(en("error.forbidden"));
    }
  });
});

describe("accounts", () => {
  test("a new account with email and admin, and its pairing link works", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/admin");
    // The FAB opens the app's new-account dialog.
    await openDialog(p, ".fab", "new");
    await p.fill('.dialog input[name="name"]', "Gus");
    await p.fill('.dialog input[name="email"]', "gus@example.org");
    await p.check('.dialog input[name="admin"]');
    await confirmDialog(p);
    // Their page opens, with their invite.
    expect(await text(p, ".link-dialog .dialog-title")).toBe(en("invite.for", { name: "Gus" }));
    const link = await p.inputValue(".link-dialog .link-url");
    const gus = (await users()).find((u) => u.name === "Gus");
    expect(new URL(p.url()).pathname).toBe(`/admin/u/${gus.id}`);
    expect(gus).toMatchObject({ email: "gus@example.org", admin: true, disabled: false });
    await click(p, ".link-dialog .dialog-actions a.btn");
    await p.goto("/admin");
    await nowAndAfterReload(p, async () => {
      expect(await pill(p, gus.id, en("admin.admin")).count()).toBe(1);
      expect(await text(p, `#user-${gus.id} .sub-line`)).toContain("gus@example.org");
    });

    const other = await w.browser.newContext({ baseURL: w.base });
    const op = await other.newPage();
    await op.goto(link);
    expect(await text(op, ".welcome-title")).toBe(en("invite.title", { admin: "Alex" }));
    expect(await text(op, ".welcome-text")).toBe(en("invite.text", { name: "Gus" }));
    await settle(op, () => op.click('form[action^="/invite/"] button'));
    // A new account chooses how to sign in first.
    expect(new URL(op.url()).pathname).toBe("/setup");
    await other.close();
    expect((await user(gus.id)).devices.length).toBe(1);
  });

  test("an email that is taken is refused and the dialog keeps what was typed", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/admin?dialog=new");
    const before = (await users()).length;
    await p.fill('.dialog input[name="name"]', "Second Bea");
    await p.fill('.dialog input[name="email"]', "bea@example.org");
    await confirmDialog(p);
    expect(await text(p, ".dialog .field.invalid .supporting")).toBe(en("admin.email.taken"));
    expect(await p.inputValue('.dialog input[name="name"]')).toBe("Second Bea");
    expect(await p.inputValue('.dialog input[name="email"]')).toBe("bea@example.org");
    expect((await users()).length).toBe(before);
  });

  test("rename an account and set its email; a taken or wrong email is refused", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Hana" });
    const id = made.user.id;
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, id);
    await p.fill(field("name", "name"), "Hanna");
    await click(p, save("name"));
    expect((await flash(p)).ok).toBe(en("me.saved"));
    await nowAndAfterReload(p, async () => {
      expect(await p.inputValue(field("name", "name"))).toBe("Hanna");
      expect(await text(p, ".top-title")).toBe("Hanna");
      expect(await text(p, ".person-hero .hero-name")).toBe("Hanna");
    });
    expect((await user(id)).name).toBe("Hanna");

    // A blank name comes back with what was typed, and nothing changes.
    await p.fill(field("name", "name"), "  ");
    expect(await p.locator(save("name")).isDisabled()).toBe(true);
    await forceSave(p, "name");
    expect((await flash(p)).err).toBe(en("me.name.invalid"));
    expect(await p.inputValue(field("name", "name"))).toBe("  ");
    expect((await user(id)).name).toBe("Hanna");
    await p.reload();
    expect(await p.inputValue(field("name", "name"))).toBe("Hanna");

    await p.fill(field("email", "email"), "hanna@example.org");
    await click(p, save("email"));
    await nowAndAfterReload(p, async () => {
      expect(await p.inputValue(field("email", "email"))).toBe("hanna@example.org");
      expect(await text(p, ".person-hero .hero-email")).toBe("hanna@example.org");
    });
    expect((await user(id)).email).toBe("hanna@example.org");

    // Bea's email is taken; the field keeps it with the reason, the server keeps Hanna's.
    await p.fill(field("email", "email"), "bea@example.org");
    await click(p, save("email"));
    expect((await flash(p)).err).toBe(en("admin.email.taken"));
    expect(await p.inputValue(field("email", "email"))).toBe("bea@example.org");
    expect((await user(id)).email).toBe("hanna@example.org");
    // Past the browser's own check: not an email at all.
    await p.locator(field("email", "email")).evaluate((e) => ((e as HTMLInputElement).type = "text"));
    await p.fill(field("email", "email"), "not an email");
    await click(p, save("email"));
    expect((await flash(p)).err).toBe(en("admin.email.invalid"));
    expect((await user(id)).email).toBe("hanna@example.org");

    // The accounts list shows the new values.
    await click(p, ".top-bar .nav-icon");
    expect(await text(p, `#user-${id} .li-title .name`)).toBe("Hanna");
    expect(await text(p, `#user-${id} .sub-line`)).toContain("hanna@example.org");
  });

  test("set and clear an account's username; a bad or taken one is refused", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Kees" });
    const id = made.user.id;
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, id);
    // Without an email or a username there is nothing to reset a password for.
    expect(await p.locator(save("reset")).isDisabled()).toBe(true);
    expect(await text(p, ".links-card .card-help")).toBe(en("admin.reset.needsemail"));
    expect(await p.locator(save("alias")).isDisabled()).toBe(true);
    await p.fill(field("alias", "alias"), "Kees.V");
    await click(p, save("alias"));
    expect((await flash(p)).ok).toBe(en("me.saved"));
    await nowAndAfterReload(p, async () => {
      expect(await p.inputValue(field("alias", "alias"))).toBe("kees.v");
      expect(await p.locator(save("alias")).isDisabled()).toBe(true);
      expect(await p.locator(save("reset")).isDisabled()).toBe(false);
    });
    expect((await user(id)).alias).toBe("kees.v");

    // Not a username: comes back with what was typed and why; the server keeps the old one.
    await p.fill(field("alias", "alias"), "k");
    await click(p, save("alias"));
    expect((await flash(p)).err).toBe(en("alias.invalid"));
    expect(await p.inputValue(field("alias", "alias"))).toBe("k");
    expect((await user(id)).alias).toBe("kees.v");
    // Taken by Bea.
    await w.api(w.bea.token, "PATCH", "/api/me", { alias: "bea.taken" });
    await p.fill(field("alias", "alias"), "bea.taken");
    await click(p, save("alias"));
    expect((await flash(p)).err).toBe(en("alias.taken"));
    expect((await user(id)).alias).toBe("kees.v");
    await w.api(w.bea.token, "PATCH", "/api/me", { alias: null });

    // The accounts list shows it next to the devices.
    await p.goto("/admin");
    expect(await text(p, `#user-${id} .sub-line`)).toContain("kees.v");

    // Cleared.
    await openAccount(p, id);
    await p.fill(field("alias", "alias"), "");
    await click(p, save("alias"));
    await nowAndAfterReload(p, async () => expect(await p.inputValue(field("alias", "alias"))).toBe(""));
    expect((await user(id)).alias).toBeNull();
  });

  test("someone with a password keeps an email or a username", async () => {
    // Chris joined with an email and a password, and has no username.
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, w.chris.id);
    await p.fill(field("email", "email"), "");
    await click(p, save("email"));
    expect((await flash(p)).err).toBe(en("admin.signin.keep"));
    expect(await p.inputValue(field("email", "email"))).toBe("");
    expect((await user(w.chris.id)).email).toBe("chris@example.org");
    await p.reload();
    expect(await p.inputValue(field("email", "email"))).toBe("chris@example.org");
    // With a username, the email may go; then the username has to stay.
    await p.fill(field("alias", "alias"), "chris");
    await click(p, save("alias"));
    await p.fill(field("email", "email"), "");
    await click(p, save("email"));
    expect((await flash(p)).ok).toBe(en("me.saved"));
    expect((await user(w.chris.id)).email).toBeNull();
    await p.fill(field("alias", "alias"), "");
    await click(p, save("alias"));
    expect((await flash(p)).err).toBe(en("admin.signin.keep"));
    // The refused form keeps what was typed; the page from the server has the username.
    expect(await p.inputValue(field("alias", "alias"))).toBe("");
    await p.reload();
    expect(await p.inputValue(field("alias", "alias"))).toBe("chris");
    expect((await user(w.chris.id)).alias).toBe("chris");
    await w.api(w.alex.token, "POST", `/api/admin/users/${w.chris.id}`, { email: "chris@example.org", alias: null });
  });

  test("a name typed but not saved is gone after leaving and coming Back", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Ines" });
    const id = made.user.id;
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, id);
    // Save stays off until the field differs from what the server has, as in the app.
    expect(await p.locator(save("name")).isDisabled()).toBe(true);
    await p.fill(field("name", "name"), "Not saved");
    expect(await p.locator(save("name")).isDisabled()).toBe(false);
    await click(p, ".top-bar .nav-icon");
    expect(new URL(p.url()).pathname).toBe("/admin");
    await p.goBack();
    await eventually(async () => {
      expect(new URL(p.url()).pathname).toBe(`/admin/u/${id}`);
      expect(await p.inputValue(field("name", "name"))).toBe("Ines");
      expect(await p.locator(save("name")).isDisabled()).toBe(true);
    });
    expect((await user(id)).name).toBe("Ines");
  });

  test("make admin and back, disable and enable, each with the app's switch", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Jop" });
    const id = made.user.id;
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, id);
    const sw = (row: string) => p.getAttribute(`#${row} .switch-btn`, "aria-checked");

    await click(p, "#toggle-admin .switch-btn");
    await nowAndAfterReload(p, async () => expect(await sw("toggle-admin")).toBe("true"));
    expect((await user(id)).admin).toBe(true);
    // Taking admin away asks first.
    await openDialog(p, "#toggle-admin .switch-btn", "demote");
    await confirmDialog(p);
    await nowAndAfterReload(p, async () => expect(await sw("toggle-admin")).toBe("false"));
    expect((await user(id)).admin).toBe(false);

    await openDialog(p, "#toggle-disabled .switch-btn", "disable");
    await confirmDialog(p);
    await nowAndAfterReload(p, async () => {
      expect(await sw("toggle-disabled")).toBe("true");
      // No links for a disabled account.
      expect(await p.locator(save("invite")).count()).toBe(0);
    });
    expect((await user(id)).disabled).toBe(true);
    await p.goto("/admin");
    expect(await pill(p, id, en("admin.disabled")).count()).toBe(1);
    await click(p, `#user-${id}`);
    await click(p, "#toggle-disabled .switch-btn");
    await nowAndAfterReload(p, async () => expect(await sw("toggle-disabled")).toBe("false"));
    expect((await user(id)).disabled).toBe(false);
  });

  test("an admin can't disable or demote themself", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, w.alex.id);
    expect(await p.locator("#toggle-admin, #toggle-disabled").count()).toBe(0);
    // Not even by address.
    await p.goto(`/admin/u/${w.alex.id}?dialog=disable`);
    expect(await p.locator(".dialog-layer").count()).toBe(0);
  });

  test("a disabled account's open pages sign out", async () => {
    const made = await w.api(w.alex.token, "POST", "/api/admin/users", { name: "Ivo" });
    const ivo = await w.open(made.user.id);
    extra.push(ivo);
    await ivo.page.goto("/me");
    s = await w.open(w.alex.id);
    await s.page.goto(`/admin/u/${made.user.id}?dialog=disable`);
    await confirmDialog(s.page);
    await ivo.page.goto("/");
    expect(new URL(ivo.page.url()).pathname).toBe("/login");
    ivo.errors.splice(0);
  });

  test("a pairing link and a reset link for someone", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, w.bea.id);
    await click(p, save("invite"));
    expect(await text(p, ".link-dialog .dialog-title")).toBe(en("admin.link", { name: "Bea" }));
    expect(await p.inputValue(".link-dialog .link-url")).toStartWith(w.base + "/invite/");
    await click(p, ".link-dialog .dialog-actions a.btn");

    await click(p, save("reset"));
    expect(await text(p, ".link-dialog .dialog-title")).toBe(en("admin.reset.for", { name: "Bea" }));
    const link = await p.inputValue(".link-dialog .link-url");
    expect(link).toStartWith(w.base + "/reset/");

    // Bea opens it, picks a password and is signed in; the password works for signing in.
    const other = await w.browser.newContext({ baseURL: w.base });
    const op = await other.newPage();
    await op.goto(link);
    await op.fill('input[name="password"]', "bea-new-password");
    await settle(op, () => op.click('form[action^="/reset/"] button'));
    expect(new URL(op.url()).pathname).toBe("/me");
    expect((await flash(op)).ok).toBe(en("me.password.changed"));
    expect(await text(op, "#row-name .li-sub")).toBe("Bea");
    await other.close();
    expect((await user(w.bea.id)).has_password).toBe(true);
  });

  test("revoke someone's device", async () => {
    const token = await w.device(w.bea.id, "Old tablet");
    const dev = (await user(w.bea.id)).devices.find((d: any) => d.name === "Old tablet" && !d.revoked_at);
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, w.bea.id);
    const btn = `a.device-btn[data-device="${dev.id}"]`;
    await openDialog(p, btn, "revoke");
    expect(await text(p, ".dialog-title")).toBe(en("me.revoke.title", { name: "Old tablet" }));
    await confirmDialog(p);
    expect(new URL(p.url()).pathname).toBe(`/admin/u/${w.bea.id}`);
    await nowAndAfterReload(p, async () => expect(await p.locator(btn).count()).toBe(0));
    const r = await fetch(w.base + "/api/me", { headers: { authorization: `Bearer ${token}` } });
    expect(r.status).toBe(401);
  });
});

describe("groups", () => {
  test("make, fill, rename, empty and delete a group", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/admin");
    await openDialog(p, "#group-new a", "group");
    await p.fill('.dialog input[name="name"]', "Climbers");
    await confirmDialog(p);
    const g = (await groups()).find((x) => x.name === "Climbers");
    expect(g).toBeTruthy();
    await nowAndAfterReload(p, async () => expect(await text(p, `#group-${g.id} .li-title`)).toBe("Climbers"));

    // Who to add comes in the People list's order (invited first), as in the app.
    const people = await p.locator('[id^="user-"]').evaluateAll((rows) => rows.map((r) => r.id.slice("user-".length)));
    await click(p, `#group-${g.id}`);
    expect(new URL(p.url()).pathname).toBe(`/admin/g/${g.id}`);
    const outside = await p.locator(".group-outside .outside-row").evaluateAll((rows) => rows.map((r) => r.id.slice("add-".length)));
    // Blocked people are not offered, so those of the People list that are, in its order.
    expect(outside).toEqual(people.filter((id) => outside.includes(id)));
    await click(p, `#add-${w.bea.id}`);
    await nowAndAfterReload(p, async () => {
      expect(await p.locator(".group-people .li-title").allInnerTexts()).toEqual(["Bea"]);
      expect(await p.locator(`#add-${w.bea.id}`).count()).toBe(0);
    });
    expect((await groups()).find((x) => x.id === g.id).users.map((u: any) => u.id)).toEqual([w.bea.id]);

    await p.fill(field("rename", "name"), "Boulderers");
    await click(p, save("rename"));
    await nowAndAfterReload(p, async () => {
      expect(await text(p, ".top-title")).toBe("Boulderers");
      expect(await p.inputValue(field("rename", "name"))).toBe("Boulderers");
    });
    expect((await groups()).find((x) => x.id === g.id).name).toBe("Boulderers");
    // A blank name is refused and keeps what was typed.
    await p.fill(field("rename", "name"), " ");
    expect(await p.locator(save("rename")).isDisabled()).toBe(true);
    await forceSave(p, "rename");
    expect((await flash(p)).err).toBe(en("admin.group.invalid"));
    expect((await groups()).find((x) => x.id === g.id).name).toBe("Boulderers");

    await p.goto(`/admin/g/${g.id}`);
    await click(p, `#member-${w.bea.id} form button`);
    await nowAndAfterReload(p, async () => expect(await p.locator(".group-people").count()).toBe(0));
    expect((await groups()).find((x) => x.id === g.id).users).toEqual([]);

    await openDialog(p, ".group-delete a", "delete");
    await confirmDialog(p);
    expect(new URL(p.url()).pathname).toBe("/admin");
    expect((await flash(p)).ok).toBe(en("admin.group.deleted", { name: "Boulderers" }));
    await nowAndAfterReload(p, async () => expect(await p.locator(`#group-${g.id}`).count()).toBe(0));
    expect((await groups()).some((x) => x.id === g.id)).toBe(false);
  });

  test("a person's groups from their own page", async () => {
    const g = await w.api(w.alex.token, "POST", "/api/admin/groups", { name: "Neighbours" });
    s = await w.open(w.alex.id);
    const p = s.page;
    await openAccount(p, w.bea.id);
    const chosen = () => p.locator(".groups-card .chip.input > span:not(.avatar)").allInnerTexts();
    await click(p, `.groups-card form[action="/admin/groups/join"]:has(input[value="${g.id}"]) button`);
    await nowAndAfterReload(p, async () => expect((await chosen()).map((x) => x.trim())).toContain("Neighbours"));
    expect((await user(w.bea.id)).groups.map((x: any) => x.id)).toContain(g.id);
    await p.goto("/admin");
    expect(await p.locator(`#user-${w.bea.id} .pill-row .tag-pill`, { hasText: "Neighbours" }).count()).toBe(1);
    await click(p, `#user-${w.bea.id}`);
    await click(p, `.groups-card form[action="/admin/groups/${g.id}"] button`);
    await nowAndAfterReload(p, async () => expect(await chosen()).toEqual([]));
    expect((await user(w.bea.id)).groups).toEqual([]);
    await w.api(w.alex.token, "DELETE", `/api/admin/groups/${g.id}`);
  });

  test("who a person can pick follows the groups", async () => {
    s = await w.open(w.bea.id);
    const p = s.page;
    await p.goto("/new");
    // The members card says it; the "Two of us" card, hidden until picked, says it too.
    expect(await p.locator(".nobody:visible").count()).toBe(1);
    expect(await p.locator('input[name="users"]').count()).toBe(0);
    const g = await w.api(w.alex.token, "POST", "/api/admin/groups", { name: "Friends" });
    await w.api(w.alex.token, "POST", `/api/admin/groups/${g.id}/users`, { user: w.alex.id });
    await w.api(w.alex.token, "POST", `/api/admin/groups/${g.id}/users`, { user: w.bea.id });
    await p.reload();
    expect(await p.locator(".nobody:visible").count()).toBe(0);
    expect(await p.locator('input[name="users"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual([w.alex.id]);
    expect((await w.api(w.bea.token, "GET", "/api/users")).map((u: any) => u.id)).toEqual([w.alex.id]);
    await w.api(w.alex.token, "DELETE", `/api/admin/groups/${g.id}`);
    await p.reload();
    expect(await p.locator(".nobody:visible").count()).toBe(1);
  });
});
