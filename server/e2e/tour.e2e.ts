// The first-run tour and the help around it, as the app has them: Cleo, new, finishes setup and
// gets the tour once; Next walks its four screens and Skip ends it for good, on the server too; the
// profile's row replays it and lands back there without changing anything; her home without
// groups is one empty state with one button. And an (i) opens its hint and OK closes it, over a
// page and over the entry form, where what was typed stays.

import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { BrowserContext, Page } from "playwright-core";
import { translator } from "../src/i18n";
import { click, GROUP, layoutProblems, PHONE, type Session, startWorld, TEST_MS, text, untranslated, watch, type World } from "./harness";

setDefaultTimeout(TEST_MS);
const en = translator("en");
const nl = translator("nl");

let w: World;
let s: Session | undefined;
/** Cleo's phone: signed out at first, it stays hers through the tour's tests. */
let cleo: { ctx: BrowserContext; page: Page; errors: string[] };

beforeAll(async () => {
  w = await startWorld();
  const ctx = await w.browser.newContext({ ...PHONE, locale: "en-GB", baseURL: w.base, extraHTTPHeaders: { "cf-connecting-ip": "e2e-tour-cleo" } });
  const page = await ctx.newPage();
  cleo = { ctx, page, errors: watch(page) };
});
afterAll(async () => {
  await cleo?.ctx.close();
  await w?.stop();
});
afterEach(async () => {
  const errors = [...(s?.errors.splice(0) ?? []), ...cleo.errors.splice(0)];
  await s?.context.close();
  s = undefined;
  expect(errors).toEqual([]);
});

const STEPS = ["groups", "add", "balances", "pay"];
const path = (p: Page) => new URL(p.url()).pathname + new URL(p.url()).search;

/** The tour's screen as drawn: its title, which dot is on, and the buttons it has. */
async function screen(p: Page) {
  const dots = await p.locator(".tour-dot-i").evaluateAll((ds) => ds.map((d) => d.classList.contains("on")));
  return {
    title: await text(p, ".tour-title"),
    dot: dots.indexOf(true),
    dots: dots.length,
    skip: await p.locator("#tour-skip").count(),
    next: await p.locator("#tour-next").count(),
    done: await p.locator("#tour-done").count(),
  };
}

/** Cleo's tour_seen as the server has it, through the API with a device of hers. */
const cleoSawTour = async () => (await w.api(await w.device(w.cleo.id, "API check"), "GET", "/api/me")).tour_seen as boolean;

describe("the first-run tour", () => {

  test("Cleo finishes setup and gets the tour; Next walks its four screens, Skip ends it for good", async () => {
    const p = cleo.page;
    await p.goto(await w.inviteCleo());
    await click(p, 'form[action^="/invite/"] button');
    expect(new URL(p.url()).pathname).toBe("/setup");
    await p.fill('input[name="alias"]', "cleo");
    await p.fill('input[name="password"]', "cleos-password");
    await click(p, 'form[action="/setup"] button');

    // Her first home page is the tour, screen by screen as in the app.
    expect(path(p)).toBe("/tour");
    for (const [i, key] of STEPS.entries()) {
      const last = i === STEPS.length - 1;
      expect(await screen(p)).toEqual({ title: en(`tour.${key}.title`), dot: i, dots: 4, skip: last ? 0 : 1, next: last ? 0 : 1, done: last ? 1 : 0 });
      expect(await text(p, ".tour-text")).toBe(en(`tour.${key}`));
      expect(await p.getAttribute("#tour-dots", "aria-label")).toBe(en("tour.step", { n: i + 1, total: 4 }));
      expect(await layoutProblems(p)).toEqual([]);
      if (!last) {
        await click(p, "#tour-next");
        expect(path(p)).toBe(`/tour?step=${i + 2}`);
      }
    }
    expect(await cleoSawTour()).toBe(false);

    // Back on the first screen, Skip ends it: home, and the server remembers.
    await p.goto("/tour");
    await click(p, "#tour-skip");
    expect(path(p)).toBe("/");
    expect(await cleoSawTour()).toBe(true);
    await p.reload();
    expect(path(p)).toBe("/");
    expect(await text(p, ".top-big-sub")).toBe("Cleo");
  });

  test("her home without groups is the empty state with its one button, no hero and no FAB", async () => {
    const p = cleo.page;
    await p.goto("/");
    expect(await text(p, ".empty-title")).toBe(en("home.empty.title"));
    expect(await text(p, ".empty-text")).toBe(en("home.empty"));
    expect(await text(p, "#home-start")).toBe(en("home.empty.button"));
    expect(await p.locator(".fab, .home-hero, .section-header").count()).toBe(0);
    expect(await layoutProblems(p)).toEqual([]);
    await click(p, "#home-start");
    expect(new URL(p.url()).pathname).toBe("/new");
  });

  test("the profile's row replays it and lands back on the profile, the flag unchanged", async () => {
    const p = cleo.page;
    await p.goto("/me");
    expect(await text(p, "#row-tour .li-title")).toBe(en("tour.replay"));
    await click(p, "#row-tour");
    expect(path(p)).toBe("/tour?from=me");
    await click(p, "#tour-next");
    expect(path(p)).toBe("/tour?step=2&from=me");
    // Skip from a replay goes back too.
    await click(p, "#tour-skip");
    expect(path(p)).toBe("/me");
    await p.goto("/tour?step=4&from=me");
    await click(p, "#tour-done");
    expect(path(p)).toBe("/me");
    expect(await cleoSawTour()).toBe(true);
    // Home stays home.
    await p.goto("/");
    expect(path(p)).toBe("/");
  });

  test("in Dutch, on a desktop", async () => {
    s = await w.open(w.dana.id, { desktop: true, locale: "nl-NL" });
    await s.page.goto("/tour?from=me&step=3");
    expect(await screen(s.page)).toMatchObject({ title: nl("tour.balances.title"), dot: 2 });
    expect(await untranslated(s.page, "nl")).toBeNull();
    expect(await layoutProblems(s.page)).toEqual([]);
  });
});

describe("hints", () => {
  test("an (i) opens its hint, and OK closes it", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}?tab=balances`);
    await click(p, '.hint-btn[data-hint="balances"]');
    expect(await text(p, ".hint-dialog .dialog-title")).toBe(en("hint.balances.title"));
    expect(await text(p, ".hint-dialog .dialog-text")).toBe(en("hint.balances"));
    expect(new URL(p.url()).searchParams.get("h")).toBe("balances");
    expect(await layoutProblems(p)).toEqual([]);
    await click(p, ".hint-ok");
    expect(await p.locator(".hint-dialog").count()).toBe(0);
    expect(path(p)).toBe(`/l/${GROUP}?tab=balances`);
  });

  test("over the entry form it opens in place, and what was typed stays", async () => {
    s = await w.open(w.alex.id);
    const p = s.page;
    await p.goto(`/l/${GROUP}/add`);
    await p.fill('input[name="amount"]', "12.50");
    await p.click('.hint-btn[data-hint="split"]');
    await p.waitForSelector(".hint-dialog");
    expect(await text(p, ".hint-dialog .dialog-title")).toBe(en("hint.split.title"));
    await p.click(".hint-ok");
    await p.waitForSelector(".hint-dialog", { state: "detached" });
    expect(await p.inputValue('input[name="amount"]')).toBe("12.50");
  });
});
