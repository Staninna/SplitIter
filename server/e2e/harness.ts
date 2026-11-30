// The e2e harness: a throwaway server from this folder on a free port, with a scratch data folder,
// the clock started at 28 Nov 2026 and the pixel fixture seeded (tools/pixel/seed.ts), and the
// system Chrome driven by playwright-core. Each spec file gets its own server and browser.

import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Subprocess } from "bun";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { createAccounts, DIRECT, GROUP, PASSWORD, PHOTO_ENTRY, seed } from "../../tools/pixel/seed";

/** PASSWORD is what the seeded accounts chose when they finished setup. */
export { DIRECT, GROUP, PASSWORD, PHOTO_ENTRY };

const SERVER = resolve(import.meta.dir, "..");
const CLOCK = join(import.meta.dir, "clock.ts");
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const NOW = "2026-11-28T11:00:00Z";
const UA_PHONE =
  "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36";

/**
 * A phone as the website is used: 412 CSS px wide, touch, a mobile user agent. Motion is off
 * (prefers-reduced-motion), so a click never waits on a page that is still sliding in: on a busy
 * laptop that wait once ran past the test's time limit.
 */
export const PHONE = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: UA_PHONE, reducedMotion: "reduce" as const };
export const DESKTOP = { viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" as const };

/** How long one browser action may wait, and one test may take (see the note in startWorld). */
export const ACTION_MS = Number(process.env.E2E_ACTION_MS) || 150_000;
export const TEST_MS = Number(process.env.E2E_TEST_MS) || 600_000;

export interface Account {
  token: string;
  id: string;
}

export interface World {
  base: string;
  browser: Browser;
  alex: Account;
  bea: Account;
  /** Chris and Dana are in the seeded group too, each with one phone. */
  chris: Account;
  dana: Account;
  /** Cleo is new: an admin made her, she has no device or password yet, and the tour is still to come. */
  cleo: { id: string };
  /** A new sign-in link for Cleo, as the admin sends it. */
  inviteCleo: () => Promise<string>;
  /** The server's database, read-only, for what the API doesn't show (push subscriptions). */
  db: Database;
  /** A JSON API call as `token`; throws on a non-2xx answer. */
  api: <T = any>(token: string, method: string, path: string, body?: unknown) => Promise<T>;
  /** A fresh device token for an account, made the way an admin hands one out. */
  device: (userId: string, name?: string) => Promise<string>;
  /** A signed-in browser context; `errors` collects console errors and failed requests. */
  open: (userId: string, opts?: { desktop?: boolean; locale?: string; push?: boolean }) => Promise<Session>;
  stop: () => Promise<void>;
}

export interface Session {
  context: BrowserContext;
  page: Page;
  token: string;
  errors: string[];
}

async function freePort(): Promise<number> {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const p = s.port!;
  s.stop(true);
  return p;
}

let ipSeq = 0;

// Scratch files (the database, Chrome's profile) live in memory where there is a tmpfs: on a busy
// disk the heavy queue's idle IO priority can stall an fsync for a minute, and a test with it.
const SCRATCH = process.env.E2E_TMP ?? (existsSync("/dev/shm") ? "/dev/shm" : tmpdir());
// Playwright makes Chrome's profile under the temp folder.
process.env.TMPDIR = SCRATCH;

export async function startWorld(): Promise<World> {
  const data = mkdtempSync(join(SCRATCH, "splititer-e2e-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { DATA_DIR: data, PORT: String(port), PUBLIC_URL: base, E2E_NOW: NOW, TZ: process.env.TZ ?? "Europe/Amsterdam" };
  const links = createAccounts(SERVER, env, CLOCK);
  const server: Subprocess = Bun.spawn(["bun", "--preload", CLOCK, "src/main.ts"], {
    cwd: SERVER,
    env: { ...process.env, ...env },
    stdout: "ignore",
    stderr: "inherit",
  });
  // A stopped run (Ctrl-C, a timeout) takes its server along.
  const kill = () => server.kill();
  process.once("exit", kill);
  for (const sig of ["SIGINT", "SIGTERM"] as const)
    process.once(sig, () => {
      kill();
      process.exit(130);
    });
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(base + "/healthz")).ok) break;
    } catch {}
    if (i > 100) throw new Error("the e2e server did not start");
    await Bun.sleep(100);
  }

  // No throttling of pages Chrome thinks are in the background: in the heavy queue's low priority
  // a throttled page can sit on a navigation for minutes.
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-gpu"],
  });
  // Every context waits long for an element and has motion off. heavy.sh runs the suite at idle
  // IO priority, and while the laptop swaps, a page fault in Chrome can stall for over a minute;
  // a short wait then fails a test that is fine.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (o = {}) => {
    const context = await newContext({ reducedMotion: "reduce", ...o });
    context.setDefaultTimeout(ACTION_MS);
    return context;
  };
  // A receipt photo for the fixture, made by the same browser.
  const shot = await browser.newPage({ viewport: { width: 300, height: 400 } });
  await shot.setContent(`<body style="margin:0;background:#f4efe6;font:16px monospace;padding:24px"><b>BERGHUT</b><br>TOTAL 132.50</body>`);
  const receipt = new Uint8Array(await shot.screenshot({ type: "jpeg", quality: 80 }));
  await shot.close();

  const seeded = await seed(base, links, "en", receipt);

  const api = async <T = any>(token: string, method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "cf-connecting-ip": `e2e-api-${++ipSeq}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  };

  const device = async (userId: string, name = "E2E browser") => {
    const { invite_url } = await api<{ invite_url: string }>(seeded.alex.token, "POST", `/api/admin/users/${userId}/invite`);
    const res = await fetch(base + "/api/pair", {
      method: "POST",
      // Each pairing from its own address, so the per-address limit never trips the suite.
      headers: { "content-type": "application/json", "cf-connecting-ip": `e2e-pair-${++ipSeq}` },
      body: JSON.stringify({ token: invite_url.split("/").pop(), device_name: name }),
    });
    if (!res.ok) throw new Error(`pair: ${res.status} ${await res.text()}`);
    return ((await res.json()) as { token: string }).token;
  };

  const db = new Database(join(data, "splititer.sqlite"), { readonly: true });

  const open = async (userId: string, opts: { desktop?: boolean; locale?: string; push?: boolean } = {}): Promise<Session> => {
    const token = await device(userId, opts.desktop ? "E2E desktop" : "E2E phone");
    const context = await browser.newContext({ ...(opts.desktop ? DESKTOP : PHONE), locale: opts.locale ?? "en-GB", baseURL: base });
    await context.addCookies([{ name: "splititer", value: token, url: base, httpOnly: true, sameSite: "Lax" }]);
    if (opts.push) {
      await context.grantPermissions(["notifications"], { origin: base });
      await context.addInitScript(FAKE_PUSH);
    }
    const page = await context.newPage();
    return { context, page, token, errors: watch(page) };
  };

  return {
    base,
    browser,
    alex: seeded.alex,
    bea: seeded.bea,
    chris: seeded.chris,
    dana: seeded.dana,
    cleo: seeded.cleo,
    inviteCleo: seeded.inviteCleo,
    db,
    api,
    device,
    open,
    stop: async () => {
      // Neither may hold up the run: a server a timed-out test took along has exited already.
      await Promise.race([browser.close().catch(() => {}), Bun.sleep(10_000)]);
      server.kill();
      await Promise.race([server.exited, Bun.sleep(5_000)]);
      db.close();
      rmSync(data, { recursive: true, force: true });
    },
  };
}

/** Collects what a user would see go wrong: script errors, console errors and failed requests. */
export function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()} @ ${m.location().url}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/api/stream")) errors.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
  });
  return errors;
}

/**
 * Headless Chrome has no push service, so the browser side of Web Push is a stand-in that keeps
 * its subscription in localStorage, as a real one survives a reload. Everything the page sends to
 * the server is real.
 */
const FAKE_PUSH = `(() => {
  if (!("PushManager" in window)) return;
  const KEY = "e2e-push-sub";
  const make = (endpoint) => ({
    endpoint,
    expirationTime: null,
    toJSON() { return { endpoint, expirationTime: null, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } }; },
    getKey() { return null; },
    async unsubscribe() { localStorage.removeItem(KEY); return true; },
  });
  PushManager.prototype.getSubscription = async function () {
    const e = localStorage.getItem(KEY);
    return e ? make(e) : null;
  };
  PushManager.prototype.subscribe = async function () {
    const e = "https://push.example.org/e2e/" + crypto.randomUUID();
    localStorage.setItem(KEY, e);
    return make(e);
  };
})();`;

/**
 * Runs `action` and waits until what it started has landed: an htmx swap settled, or a full page
 * load. Returns which of the two it was.
 */
export async function settle(page: Page, action: () => Promise<unknown>): Promise<"htmx" | "load"> {
  const mark = `m${Math.random().toString(36).slice(2)}`;
  await page.evaluate((m) => {
    const w = window as any;
    w.__e2eMark = m;
    w.__e2eSettled = false;
    document.addEventListener("htmx:afterSettle", () => (w.__e2eSettled = true), { once: true });
  }, mark);
  await action();
  const until = Date.now() + ACTION_MS;
  while (Date.now() < until) {
    try {
      const s = await page.evaluate((m) => {
        const w = window as any;
        if (w.__e2eMark !== m) return document.readyState === "complete" ? "load" : null;
        return w.__e2eSettled ? "htmx" : null;
      }, mark);
      if (s) {
        // Let htmx:load handlers (app.js init) run after the swap.
        await page.waitForTimeout(50);
        return s;
      }
    } catch {
      // The page was navigating; ask the new one.
    }
    await page.waitForTimeout(25);
  }
  throw new Error("nothing landed in time");
}

/** Clicks and waits for the result to land; see settle(). */
export const click = (page: Page, selector: string) => settle(page, () => page.locator(selector).first().click());

/** Polls `fn` until it stops throwing, for state another tab or the server sets. */
export async function eventually<T>(fn: () => Promise<T>, ms = 60_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (Date.now() > until) throw e;
      await Bun.sleep(100);
    }
  }
}

/**
 * The visible text of the first match, whitespace collapsed. A no-break space stays one: amounts
 * keep the one between the currency and the number, as format() writes it.
 */
export async function text(page: Page, selector: string): Promise<string> {
  return ((await page.locator(selector).first().innerText()) ?? "").replace(/[^\S\u00a0]+/g, " ").trim();
}

// Words that only show when a text of the other language slipped through. "Account", "Browser"
// and "Admin" are Dutch too, so they are not on the English list.
const ONLY = {
  en: /\b(Who pays whom|Expenses|Balances|Activity|Repeating|Members|Profile|Notifications|Language|Colour|Password|Devices|You owe|You get back|Save|Delete|Edit|optional|Something went wrong|Sign in|Sign out|Groups|Circles|People)\b/,
  nl: /\b(Wie betaalt wie|Uitgaven|Saldo's|Activiteit|Vaste lasten|Leden|Profiel|Meldingen|Taal|Kleur|Wachtwoord|Apparaten|Je krijgt terug|Je moet nog betalen|Opslaan|Bewaren|Verwijderen|Wijzigen|Inloggen|Uitloggen|Groepen|Kringen|Mensen)\b/,
};

/**
 * Text on the page in the other language than `locale`: the visible text, labels, placeholders
 * and the tab title, without what people typed or named (names, the server address, inputs).
 */
export async function untranslated(page: Page, locale: "en" | "nl"): Promise<string | null> {
  const body = await page.evaluate(() => {
    const t = document.body.cloneNode(true) as HTMLElement;
    t.querySelectorAll(".li-title, .person-name, .top-big-sub, .server-url, input, textarea, select, .hero-name").forEach((e) => e.remove());
    const labels = [...document.querySelectorAll("[aria-label],[title],[placeholder]")].map((e) =>
      [e.getAttribute("aria-label"), e.getAttribute("title"), e.getAttribute("placeholder")].join(" "),
    );
    return t.innerText + " " + labels.join(" ") + " " + document.title;
  });
  return body.match(ONLY[locale === "en" ? "nl" : "en"])?.[0] ?? null;
}

/**
 * What is wrong with the page's layout as drawn: text or an icon that overlaps other text, text cut
 * off by a box that clips it (an ellipsis included, and said so: the seeded names all fit), text
 * off the side of the screen, an email or password field with no room at its right edge for a
 * password manager's icon, a person toggle's check box showing, and a button in the browser's own
 * grey. With a dialog, sheet or menu open, only what is in it counts.
 */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const layers = document.querySelectorAll(".dialog-layer");
    const root = layers.length ? layers[layers.length - 1]! : document.body;
    const shows = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.classList.length ? "." + [...el.classList].join(".") : ""}`;
    // The part of a box its clipping ancestors let through; `from` is the first ancestor to look at.
    const visible = (from: Element | null, r: DOMRect) => {
      let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
      for (let a = from; a && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const x = a.getBoundingClientRect();
        if (cs.overflowX !== "visible") [l, rr] = [Math.max(l, x.left), Math.min(rr, x.right)];
        if (cs.overflowY !== "visible") [t, b] = [Math.max(t, x.top), Math.min(b, x.bottom)];
        // What is fixed to the screen leaves the clipping of the boxes around it behind.
        if (cs.position === "fixed") break;
      }
      return rr - l > 0 && b - t > 0 ? new DOMRect(l, t, rr - l, b - t) : null;
    };
    // Fixed and sticky bars sit over the page by design; only things on the same layer can collide.
    const layer = (el: Element) => {
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) if (/fixed|sticky/.test(getComputedStyle(a).position)) return a;
      return null;
    };
    type Item = { el: Element; label: string; boxes: DOMRect[]; layer: Element | null; icon: boolean };
    const items: Item[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!n.textContent?.trim() || !el || !shows(el) || el.closest("script,style,option,.sr-only")) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      if (!lines.length) continue;
      const label = `${name(el)} "${n.textContent.trim().slice(0, 30)}"`;
      // Cut off: by a box that clips without scrolling, up to the first one fixed to the screen, or
      // by the side of the screen. A currency's name comes from the browser, and the picker cuts a
      // long one short with an ellipsis.
      const around: Element[] = [];
      for (let a: Element | null = el.closest(".currency-list") ? null : el; a && a !== document.documentElement; a = a.parentElement) {
        around.push(a);
        if (getComputedStyle(a).position === "fixed") break;
      }
      for (const a of around) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
        if ((/auto|scroll/.test(cs.overflowX) && a.scrollWidth > a.clientWidth) || (/auto|scroll/.test(cs.overflowY) && a.scrollHeight > a.clientHeight)) break;
        const x = a.getBoundingClientRect();
        const l = x.left + a.clientLeft;
        const t = x.top + a.clientTop;
        const cutX = cs.overflowX !== "visible" && lines.some((r) => r.left < l - 1.5 || r.right > l + a.clientWidth + 1.5);
        const cutY = cs.overflowY !== "visible" && lines.some((r) => r.top < t - 3 || r.bottom > t + a.clientHeight + 3);
        if (cutX || cutY) {
          // An ellipsis only shows on a block that keeps its text on one line; a flex box cuts hard.
          // A line clamp ends its last line in one too.
          const clamped = cs.webkitLineClamp !== "none" && cs.webkitLineClamp !== "";
          const ellipsis = (cutX && !cutY && cs.textOverflow === "ellipsis" && cs.whiteSpace === "nowrap" && /^(block|inline-block|list-item)$/.test(cs.display)) || (cutY && clamped);
          out.push(`${label} is cut off by ${name(a)}${ellipsis ? " with an ellipsis" : ""}`);
          break;
        }
      }
      const boxes = lines.map((r) => visible(el, r)).filter((r): r is DOMRect => !!r);
      if (boxes.some((r) => r.left < -1 || r.right > window.innerWidth + 1)) out.push(`${label} runs off the screen`);
      items.push({ el, label, boxes, layer: layer(el), icon: false });
    }
    // What is typed in a field, at its content box: it must stay clear of the field's icons. A date
    // field draws its date in a span of its own.
    for (const f of root.querySelectorAll<HTMLInputElement>("input:not([type=hidden],[type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=date]),textarea")) {
      const cs = getComputedStyle(f);
      if (!f.value || !shows(f) || cs.color === "rgba(0, 0, 0, 0)") continue;
      const r = f.getBoundingClientRect();
      const [pl, pr, pt, pb] = [cs.paddingLeft, cs.paddingRight, cs.paddingTop, cs.paddingBottom].map(parseFloat) as [number, number, number, number];
      const box = visible(f.parentElement, new DOMRect(r.left + pl, r.top + pt, r.width - pl - pr, r.height - pt - pb));
      items.push({ el: f, label: `the value of ${name(f)}[name=${f.name}]`, boxes: box ? [box] : [], layer: layer(f), icon: false });
    }
    for (const svg of root.querySelectorAll("svg")) {
      const r = svg.getBoundingClientRect();
      if (r.width < 4 || !shows(svg) || svg.parentElement?.closest("svg")) continue;
      const box = visible(svg.parentElement, r);
      items.push({ el: svg, label: `the icon in ${name(svg.parentElement!)}`, boxes: box ? [box] : [], layer: layer(svg), icon: true });
    }
    // A badge is an icon with a letter or an icon drawn on it.
    const badge = (el: Element) => el.closest(".badge,.avatar,.dialog-icon,.toggle-face,.swatch,.colour-preview");
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const [a, b] = [items[i]!, items[j]!];
        if ((a.icon && b.icon) || a.layer !== b.layer || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        if ((a.icon || b.icon) && badge(a.el) && badge(a.el) === badge(b.el)) continue;
        const hit = a.boxes.some((p) => b.boxes.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2));
        if (hit) out.push(`${a.label} overlaps ${b.label}`);
      }
    for (const f of root.querySelectorAll<HTMLInputElement>("input[type=email],input[type=password],input[autocomplete~=username]"))
      if (shows(f) && parseFloat(getComputedStyle(f).paddingRight) < 40) out.push(`${name(f)}[name=${f.name}] leaves no room for a password manager's icon`);
    // A button row draws the app's row, never the browser's grey button face.
    for (const b of root.querySelectorAll("button"))
      if (shows(b) && ["rgb(239, 239, 239)", "rgb(107, 107, 107)"].includes(getComputedStyle(b).backgroundColor)) out.push(`${name(b)} has the browser's own button face`);
    // A person toggle draws its own face; its check box stays out of sight in every state.
    for (const f of root.querySelectorAll<HTMLInputElement>(".toggle-input"))
      if (getComputedStyle(f).opacity !== "0") out.push(`the check box of ${name(f)}[name=${f.name}] shows over its toggle`);
    return out;
  });
}

/** The flash message on the page, if any. */
export async function flash(page: Page): Promise<{ ok: string | null; err: string | null }> {
  const ok = page.locator(".notice.ok .notice-text");
  const err = page.locator(".notice.error .notice-text");
  return {
    ok: (await ok.count()) ? (await ok.first().innerText()).trim() : null,
    err: (await err.count()) ? (await err.first().innerText()).trim() : null,
  };
}
