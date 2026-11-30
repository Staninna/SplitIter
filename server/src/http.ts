// Shared HTTP plumbing: config, auth, locale, rate limits, live update listeners.

import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { DomainError } from "./domain";
import { type Locale, pickLocale, translator } from "./i18n";
import type { Device, Store, User } from "./store";

export interface Config {
  dataDir: string;
  publicUrl: string;
  port: number;
  androidCertSha256: string[];
  vapidPublic: string;
}

export type Env = {
  Variables: {
    store: Store;
    config: Config;
    user: User;
    device: Device;
    locale: Locale;
  };
};

export const COOKIE = "splititer";

export function tokenOf(c: Context): string | null {
  const h = c.req.header("authorization");
  if (h?.startsWith("Bearer ")) return h.slice(7).trim();
  return getCookie(c, COOKIE) ?? null;
}

/** Sets user and device when a valid token comes along; never rejects. */
export const identify: MiddlewareHandler<Env> = async (c, next) => {
  const token = tokenOf(c);
  const store = c.get("store");
  const who = token ? store.auth(token) : null;
  if (who) {
    c.set("user", who.user);
    c.set("device", who.device);
  }
  c.set("locale", pickLocale(who?.user.locale, c.req.header("accept-language")));
  await next();
};

/**
 * What an account without a password may still do on the API: read itself and its colour, finish
 * setup, and sign out. Apps from 0.4 set a password on their profile instead of the setup screen;
 * that counts too once the account has a sign-in name.
 */
function allowedBeforeSetup(c: Context<Env>): boolean {
  const m = c.req.method;
  const p = c.req.path;
  const u = c.get("user");
  if (m === "GET") return p === "/api/me" || p === "/api/me/accent";
  if (m === "POST" && (p === "/api/me/setup" || p === "/api/logout")) return true;
  if (m === "POST" && p === "/api/me/password") return !!(u.email || u.alias);
  return m === "DELETE" && p === `/api/me/devices/${c.get("device").id}`;
}

export const requireApiUser: MiddlewareHandler<Env> = async (c, next) => {
  const u = c.get("user");
  if (!u) return c.json({ error: "unauthorized", message: "pair this device first" }, 401);
  if (!u.has_password && !allowedBeforeSetup(c))
    return c.json({ error: "setup_required", message: translator(c.get("locale"))("setup.required", { url: c.get("config").publicUrl }) }, 403);
  await next();
};

export const requireApiAdmin: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get("user")?.admin) return c.json({ error: "forbidden", message: "admins only" }, 403);
  await next();
};

/** State-changing browser requests must come from our own pages. */
export const sameOrigin: MiddlewareHandler<Env> = async (c, next) => {
  const m = c.req.method;
  if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS" && !c.req.header("authorization")) {
    const origin = c.req.header("origin");
    const expected = new URL(c.get("config").publicUrl).origin;
    const self = new URL(c.req.url).origin;
    if (origin && origin !== expected && origin !== self) {
      return c.text("cross-origin request refused", 403);
    }
  }
  await next();
};

export function clientIp(c: Context): string {
  return c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0].trim() ?? "local";
}

const buckets = new Map<string, { n: number; reset: number }>();
/** Allows `limit` hits per `windowMs` per key. */
export function rateLimited(key: string, limit = 20, windowMs = 15 * 60_000): boolean {
  const t = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < t) {
    buckets.set(key, { n: 1, reset: t + windowMs });
    if (buckets.size > 10000) for (const [k, v] of buckets) if (v.reset < t) buckets.delete(k);
    return false;
  }
  b.n++;
  return b.n > limit;
}

export function errorJson(c: Context, e: unknown) {
  if (e instanceof DomainError) return c.json({ error: e.code, message: e.message }, e.status as any);
  console.error(e);
  return c.json({ error: "server", message: "something went wrong" }, 500);
}

// ---- live updates (SSE) ------------------------------------------------------------------------

type Sub = (ledger: string, seq: number) => void;
const subs = new Map<string, Set<Sub>>();

export function subscribe(user: string, fn: Sub): () => void {
  let set = subs.get(user);
  if (!set) subs.set(user, (set = new Set()));
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (!set!.size) subs.delete(user);
  };
}

export function wireLive(store: Store) {
  store.onEvent((ledger, ev) => {
    const state = store.ledgers.get(ledger);
    if (!state) return;
    for (const m of state.members) {
      if (!m.user) continue;
      for (const fn of subs.get(m.user) ?? []) fn(ledger, ev.seq);
    }
  });
}

export function deviceName(ua: string | undefined): string {
  if (!ua) return "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  const br = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return os ? `${br} on ${os}` : br;
}

const IBAN_LENGTHS: Record<string, number> = {
  NL: 18, BE: 16, DE: 22, FR: 27, ES: 24, IT: 27, AT: 20, LU: 20, IE: 22, PT: 25, FI: 18, DK: 18, SE: 24,
  NO: 15, CH: 21, GB: 22, PL: 28, CZ: 24, SK: 24, SI: 19, HR: 21, GR: 27, CY: 28, MT: 31, EE: 20, LV: 21,
  LT: 20, HU: 28, RO: 24, BG: 22, IS: 26, LI: 21, MC: 27, SM: 27,
};

/** Normalises and checks an IBAN (mod 97); returns null when invalid. */
export function normIban(input: string): string | null {
  const s = input.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return null;
  const len = IBAN_LENGTHS[s.slice(0, 2)];
  if (len && s.length !== len) return null;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const dgt of v) rem = (rem * 10 + Number(dgt)) % 97;
  }
  return rem === 1 ? s : null;
}

export function prettyIban(iban: string): string {
  return iban.replace(/(.{4})/g, "$1 ").trim();
}
