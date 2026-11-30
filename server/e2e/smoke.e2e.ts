// Every page a link reaches, on a phone and on a desktop: it loads, nothing errors, nothing sticks
// out sideways, and every button or link on it leads somewhere.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { startWorld, TEST_MS, untranslated, type World } from "./harness";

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
