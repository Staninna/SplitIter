// Every page a link reaches, on a phone and on a desktop: it loads, nothing errors, nothing sticks
// out sideways, no text is cut off or drawn over other text, in light and in dark, and every
// button or link on it leads somewhere.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { eventually, GROUP, layoutProblems, PHOTO_ENTRY, settle, startWorld, TEST_MS, untranslated, type World } from "./harness";

setDefaultTimeout(TEST_MS);

let w: World;

beforeAll(async () => {
  w = await startWorld();
});
afterAll(async () => {
  await w?.stop();
});

/**
 * Same-origin page links on the current page, without downloads, fragments or sign-out. A currency
 * picker's options are left out: each is the same form with another of some 300 currencies.
 */
async function links(p: Page, base: string): Promise<string[]> {
  const hrefs = await p.locator("a[href]").evaluateAll((as) =>
    as.filter((a) => !a.hasAttribute("download") && a.getAttribute("target") !== "_blank" && !a.hasAttribute("data-pick")).map((a) => (a as HTMLAnchorElement).href),
  );
  return hrefs
    .filter((h) => h.startsWith(base) && !h.includes("/api/"))
    .map((h) => {
      const u = new URL(h);
      u.hash = "";
      return u.pathname + u.search;
    });
}

/** Buttons that do nothing: a plain button with no form, no script hook and no popover to open. */
async function deadButtons(p: Page): Promise<string[]> {
  return p.locator("button").evaluateAll((bs) =>
    bs
      .filter((b) => {
        const el = b as HTMLButtonElement;
        if (el.closest("[hidden]") || el.disabled) return false;
        if (el.type === "submit" && el.form) return false;
        if (el.hasAttribute("data-copy") || el.hasAttribute("data-share") || el.id || el.classList.contains("photo-remove")) return false;
        return true;
      })
      .map((b) => b.outerHTML.slice(0, 160)),
  );
}

async function crawl(desktop: boolean) {
  const s = await w.open(w.alex.id, { desktop });
  const p = s.page;
  const seen = new Set<string>();
  const queue = ["/", "/me", "/admin", "/new", "/new?kind=direct"];
  const problems: string[] = [];
  while (queue.length && seen.size < 250) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const res = await p.goto(path);
    if (!res || res.status() !== 200) {
      problems.push(`${path}: HTTP ${res?.status()}`);
      continue;
    }
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${path}: ${wide}px wider than the screen`);
    for (const b of await deadButtons(p)) problems.push(`${path}: a button that does nothing: ${b}`);
    // Each colour scheme draws its own colours and the odd icon of its own.
    const drawn = new Set<string>();
    for (const colorScheme of ["light", "dark"] as const) {
      await p.emulateMedia({ colorScheme });
      for (const m of await layoutProblems(p)) drawn.add(`${path}: ${m}`);
    }
    problems.push(...drawn);
    for (const l of await links(p, w.base)) if (!seen.has(l)) queue.push(l);
  }
  problems.push(...s.errors.splice(0));
  await s.context.close();
  return { seen, problems };
}

describe("every page", () => {
  test("on a phone", async () => {
    const { seen, problems } = await crawl(false);
    expect(seen.size).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });

  test("on a desktop", async () => {
    const { seen, problems } = await crawl(true);
    expect(seen.size).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });

  test("in Dutch, with no English left on the pages", async () => {
    await w.api(w.alex.token, "PATCH", "/api/me", { locale: "nl" });
    const s = await w.open(w.alex.id, { locale: "nl-NL" });
    const p = s.page;
    const found: string[] = [];
    for (const path of ["/", "/me", "/admin", "/new", "/l/pixel-ski-trip", "/l/pixel-ski-trip?tab=balances", "/l/pixel-ski-trip?tab=stats", "/l/pixel-ski-trip?tab=recurring", "/l/pixel-ski-trip?tab=members", "/l/pixel-ski-trip?tab=activity", "/l/pixel-ski-trip?dialog=menu", "/l/pixel-ski-trip?tab=members&dialog=member&m=m-chris", "/me?dialog=iban", "/admin?dialog=new", "/l/pixel-ski-trip/add", "/l/pixel-ski-trip/e/pixel-e-dinner", "/l/pixel-ski-trip/rules/new"]) {
      await p.goto(path);
      const m = await untranslated(p, "nl");
      if (m) found.push(`${path}: "${m}"`);
    }
    expect(found).toEqual([]);
    expect(s.errors).toEqual([]);
    await s.context.close();
    await w.api(w.alex.token, "PATCH", "/api/me", { locale: "en" });
  });
});

describe("fields and dialogs in every state", () => {
  test("browser autofill keeps a field's colours, outline and room on the right", async () => {
    const s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto("/admin?dialog=new");
    // Chrome fills the field as it does from a saved address.
    const cdp = await s.context.newCDPSession(p);
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".dialog input[name=email]" });
    const { node } = await cdp.send("DOM.describeNode", { nodeId });
    await cdp.send("Autofill.trigger", { fieldId: node.backendNodeId, address: { fields: [{ name: "EMAIL_ADDRESS", value: "someone@example.org" }] } } as any);
    const email = p.locator(".dialog input[name=email]");
    await eventually(async () => expect(await email.evaluate((e) => e.matches(":autofill"))).toBe(true));
    // The field's own background is what its label sits on; the fill covers the browser's tint.
    const look = () =>
      email.evaluate((e) => {
        const cs = getComputedStyle(e);
        const fill = getComputedStyle(e.parentElement!.querySelector("span")!).backgroundColor;
        return { covered: cs.boxShadow.includes(`${fill} 0px 0px 0px 100px inset`), end: cs.paddingRight };
      });
    expect(await look()).toEqual({ covered: true, end: "48px" });
    await email.hover();
    expect(await look()).toEqual({ covered: true, end: "48px" });
    await email.focus();
    expect(await look()).toEqual({ covered: true, end: "48px" });
    expect(s.errors).toEqual([]);
    await s.context.close();
  });

  test("a refused field keeps its error outline when hovered and focused", async () => {
    const s = await w.open(w.alex.id, { desktop: true });
    const p = s.page;
    await p.goto("/me?dialog=name");
    await p.fill(".dialog input[name=name]", "   ");
    await settle(p, () => p.locator(".dialog-actions button[type=submit]").click());
    const field = p.locator(".dialog .field.invalid input");
    const error = await p.locator(".dialog .field.invalid .supporting").evaluate((e) => getComputedStyle(e).color);
    const outline = () => field.evaluate((e) => getComputedStyle(e).boxShadow);
    expect(await outline()).toBe(`${error} 0px 0px 0px 2px inset`);
    await field.hover();
    expect(await outline()).toBe(`${error} 0px 0px 0px 2px inset`);
    await field.focus();
    expect(await outline()).toBe(`${error} 0px 0px 0px 2px inset`);
    expect(s.errors).toEqual([]);
    await s.context.close();
  });

  test("the top bar's menu hangs under its ⋮ button, on a phone and on a desktop", async () => {
    for (const desktop of [false, true]) {
      const s = await w.open(w.alex.id, { desktop });
      const p = s.page;
      await p.goto("/l/pixel-ski-trip?dialog=menu");
      const [button, menu] = await Promise.all([p.locator('.top-actions a[href*="dialog=menu"]').boundingBox(), p.locator(".dropdown").boundingBox()]);
      // Its end lines up with the button's end, as in the app.
      expect({ desktop, end: Math.round(button!.x + button!.width - (menu!.x + menu!.width)) }).toEqual({ desktop, end: 0 });
      expect(s.errors).toEqual([]);
      await s.context.close();
    }
  });

  test("every control reached with Tab shows that it has focus, its whole ring in sight", async () => {
    const s = await w.open(w.alex.id);
    const p = s.page;
    const cut: string[] = [];
    for (const path of ["/l/pixel-ski-trip?tab=members", "/l/pixel-ski-trip?tab=activity", "/me", "/me?dialog=colour", "/l/pixel-ski-trip/add", "/l/pixel-ski-trip/add?dialog=currency"]) {
      await p.goto(path);
      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) {
        await p.keyboard.press("Tab");
        const r = await p.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          if (el === document.body) return null;
          const cs = getComputedStyle(el);
          const label = `${el.tagName.toLowerCase()} ${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 20)}`;
          const r = el.getBoundingClientRect();
          const key = `${label} at ${Math.round(r.left + scrollX)},${Math.round(r.top + scrollY)}`;
          // Focused, it must look different from unfocused: a ring, an outline or a fill on it or
          // around it. A text field shows its caret, and the amount field nothing else, as in the app.
          const look = () =>
            [el, el.parentElement!, ...el.querySelectorAll("*")]
              .map((e) => {
                const c = getComputedStyle(e);
                return [c.outlineStyle, c.outlineWidth, c.outlineColor, c.boxShadow, c.backgroundColor, c.borderColor].join();
              })
              .join(";");
          const on = look();
          el.blur();
          const off = look();
          el.focus();
          const typed = el.matches("input:not([type=range],[type=checkbox],[type=radio]),textarea");
          if (on === off && !typed) return { label, key, cut: "shows no focus" };
          if (cs.outlineStyle === "none") return { label, key, cut: "" };
          // The ring's outer edge, and the boxes around it that clip; the screen's edge may take 1 px.
          const grow = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
          for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
            const ac = getComputedStyle(a);
            if (ac.overflowX === "visible" && ac.overflowY === "visible") continue;
            const b = a.getBoundingClientRect();
            const over = Math.max(b.left - (r.left - grow), r.right + grow - b.right, b.top - (r.top - grow), r.bottom + grow - b.bottom);
            if (over > 1.5) return { label, key, cut: `${a.tagName.toLowerCase()}.${a.className} by ${Math.round(over)} px` };
          }
          return { label, key, cut: "" };
        });
        if (!r || seen.has(r.key)) break;
        seen.add(r.key);
        if (r.cut) cut.push(`${path}: ${r.label}: ${r.cut}`);
      }
    }
    expect(cut).toEqual([]);
    expect(s.errors).toEqual([]);
    await s.context.close();
  });

  test("Tab goes round an open dialog, sheet or menu and never to the page under it", async () => {
    const s = await w.open(w.alex.id, { desktop: true });
    const p = s.page;
    for (const path of ["/me?dialog=name", "/l/pixel-ski-trip?dialog=menu", "/l/pixel-ski-trip?tab=members&dialog=member&m=m-chris", "/l/pixel-ski-trip?tab=members&dialog=member&m=m-alex", "/l/pixel-ski-trip?tab=balances&dialog=paid", "/admin?dialog=new"]) {
      await p.goto(path);
      for (const key of ["Tab", "Shift+Tab"])
        for (let i = 0; i < 8; i++) {
          await p.keyboard.press(key);
          const where = await p.evaluate(() => {
            const a = document.activeElement!;
            // Nothing focused is fine too: a menu whose every item is off has nothing to go to.
            return document.querySelector(".dialog-layer")!.contains(a) || a === document.body ? "in" : `${a.tagName} ${a.textContent?.trim().slice(0, 30)}`;
          });
          expect(`${path} ${key} ${i}: ${where}`).toBe(`${path} ${key} ${i}: in`);
        }
    }
    expect(s.errors).toEqual([]);
    await s.context.close();
  });
});

describe("a large font", () => {
  // Android's font size turned up: every text 30 % larger in boxes of the same size. The page fits
  // again on resize, as after the phone's setting changes.
  async function largeFont(p: Page) {
    await p.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>("body *")];
      const rules = all.map((el, i) => {
        el.dataset.large = String(i);
        const cs = getComputedStyle(el);
        const lh = parseFloat(cs.lineHeight);
        return `[data-large="${i}"] { font-size: ${parseFloat(cs.fontSize) * 1.3}px; ${Number.isNaN(lh) ? "" : `line-height: ${lh * 1.3}px;`} }`;
      });
      const sheet = document.createElement("style");
      sheet.textContent = rules.join("\n");
      document.head.append(sheet);
      dispatchEvent(new Event("resize"));
    });
  }

  test("keeps amounts, labels and names readable: they shrink, wrap or end in an ellipsis", async () => {
    const found: string[] = [];
    for (const locale of ["en", "nl"]) {
      // Dutch has the longest words ("Terugbetaling").
      await w.api(w.alex.token, "PATCH", "/api/me", { locale });
      const s = await w.open(w.alex.id);
      expect(await s.page.goto("/").then(() => s.page.getAttribute("html", "lang"))).toBe(locale);
      for (const path of ["/", `/l/${GROUP}`, `/l/${GROUP}?tab=stats`, `/l/${GROUP}?tab=balances`, `/l/${GROUP}?tab=members`, `/l/${GROUP}/add`, `/l/${GROUP}/e/${PHOTO_ENTRY}`]) {
        await s.page.goto(path);
        await largeFont(s.page);
        // A one-line title may end in an ellipsis, as in the app; nothing may be cut off bare.
        for (const m of await layoutProblems(s.page)) if (!m.endsWith(" with an ellipsis")) found.push(`${locale} ${path}: ${m}`);
      }
      found.push(...s.errors);
      await s.context.close();
    }
    await w.api(w.alex.token, "PATCH", "/api/me", { locale: null });
    expect(found).toEqual([]);
  });
});

describe("long names", () => {
  // Runs last: the long names would show on every page the crawls above visit.
  test("end in an ellipsis or wrap inside their box, and never run out of it or over something", async () => {
    const long = "Maximiliaan Alexander van den Berghe-Oosterhout";
    const unbroken = "Wolfeschlegelsteinhausenbergerdorffvoralternwarengewissenhaf";
    const split = { mode: "equal", parts: ["x-alex", "x-long", "x-unbroken"].map((member) => ({ member, value: 1 })) };
    const post = (type: string, data: object) => w.api(w.alex.token, "POST", "/api/ledgers/smoke-long/events", { id: crypto.randomUUID(), type, data });
    let longId = "";
    const account = async (name: string) => (await w.api(w.alex.token, "POST", "/api/admin/users", { name })).user.id as string;
    await post("ledger.created", {
      kind: "group",
      name: "Our summer holiday in the Ardennes with the whole family",
      currency: "EUR",
      members: [
        { id: "x-alex", name: "Alex", user: w.alex.id },
        { id: "x-long", name: long, user: (longId = await account(long)) },
        { id: "x-unbroken", name: unbroken, user: await account(unbroken) },
      ],
    });
    const entry = (id: string, title: string, payer: string, amount: number) =>
      post("entry.created", { id, kind: "expense", title, date: "2026-11-20", currency: "EUR", amount, rate: null, payers: [{ member: payer, amount }], split, category: "groceries", note: null, photo: null });
    await entry("smoke-long-1", "Everything we bought at the supermarket on the way to the cabin", "x-long", 123456789);
    await entry("smoke-long-2", "Fuel", "x-unbroken", 99999999);
    const group = (await w.api(w.alex.token, "POST", "/api/admin/groups", { name: "Friends from the climbing club in Utrecht" })).id;
    // The long names ask to delete it, so the request's card shows on the ledger's pages.
    const asker = await w.device(longId);
    await w.api(asker, "POST", "/api/me/setup", { alias: "maxi.long", password: "long-names-password" });
    await w.api(asker, "POST", "/api/ledgers/smoke-long/events", { id: crypto.randomUUID(), type: "ledger.delete_requested", data: { id: "smoke-long-ask" } });
    const L = "/l/smoke-long";
    const pages = ["/", "/admin", `/admin/g/${group}`, L, `${L}?tab=balances`, `${L}?tab=members`, `${L}?tab=activity`, `${L}?tab=balances&dialog=paid&i=0`, `${L}?tab=members&dialog=member&m=x-long`, `${L}?dialog=delete-agree`, `${L}/e/smoke-long-1`, `${L}/e/smoke-long-2`, `${L}/add`];
    const found: string[] = [];
    for (const desktop of [false, true]) {
      const s = await w.open(w.alex.id, { desktop });
      for (const path of pages) {
        await s.page.goto(path);
        for (const m of await layoutProblems(s.page)) if (!m.endsWith(" with an ellipsis")) found.push(`${desktop ? "desktop" : "phone"} ${path}: ${m}`);
      }
      found.push(...s.errors);
      await s.context.close();
    }
    expect(found).toEqual([]);
  });
});
