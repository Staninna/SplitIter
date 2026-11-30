/** @jsxImportSource hono/jsx */
// The page shell and the shared pieces of the website, built as copies of the app's Material 3
// Expressive components (android/.../ui/components/Expressive.kt): shaped avatars, money pills,
// hero cards, segmented rows, section headers, the FAB and the top app bars.

import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { today } from "../dates";
import type { Locale, T } from "../i18n";
import { format } from "../money";
import type { User } from "../store";
import { pageTheme } from "../theme";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EVENODD, icons as mi } from "./icons";
import { avatarShape, avatarTone, type ShapeName, shapeClass } from "./shapes";

// A version for the stylesheets and scripts, from their contents. Pages link them with ?v=, so a
// deploy never pairs new HTML with an old cached stylesheet.
const ASSET_V = (() => {
  const dir = join(import.meta.dir, "..", "..", "static");
  const h = new Bun.CryptoHasher("sha256");
  for (const f of ["tokens.css", "app.css", "app.js"]) h.update(readFileSync(join(dir, f)));
  return h.digest("hex").slice(0, 10);
})();
const asset = (name: string) => `/static/${name}?v=${ASSET_V}`;

export interface PageProps {
  t: T;
  locale: Locale;
  title: string;
  user?: User | null;
  /** The account's colour: a stylesheet to link after tokens.css, and the theme-color surfaces. */
  theme?: { href: string | null; light: string; dark: string };
  back?: string;
  /** Show a close icon instead of the back arrow, for full-screen forms. */
  close?: boolean;
  /** No top app bar; the page shows its own heading (the welcome pages). */
  bare?: boolean;
  /** The medium flexible bar: a large title (over `subtitle`) that folds into the bar on scroll. */
  large?: boolean;
  subtitle?: string;
  /** Which part of the site this is, for scripts; the app has no navigation bar, so neither has this. */
  nav?: "home" | "me" | "admin" | null;
  /** The FAB: medium extended by default; `small` is the plain 56 px extended one. */
  fab?: { href: string; label: string; icon?: string; small?: boolean } | null;
  ledger?: string;
  children?: Child;
  actions?: Child;
}

/** The icons the pages use, with a few older names. */
export const icons = {
  ...mi,
  copy: mi.contentCopy,
  chevron: mi.chevronRight,
  device: mi.smartphone,
};

export const Icon = ({ d, size = 24 }: { d: string; size?: number }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} fill-rule={EVENODD.has(d) ? "evenodd" : undefined} />
  </svg>
);

export function Page(p: PageProps) {
  const { t, user } = p;
  const sf = p.theme ?? pageTheme({ mode: "default" });
  const large = !!p.large || p.subtitle !== undefined;
  return (
    <>
      {raw("<!doctype html>")}
      <html lang={p.locale}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          {/* No page copies for Back: a copy shows old values, so going back loads the page again. */}
          <meta name="htmx-config" content='{"historyCacheSize":0,"refreshOnHistoryMiss":true}' />
          <meta name="theme-color" media="(prefers-color-scheme: light)" content={sf.light} />
          <meta name="theme-color" media="(prefers-color-scheme: dark)" content={sf.dark} />
          <title>{p.title === t("app") ? t("app") : `${p.title} · ${t("app")}`}</title>
          <link rel="icon" href="/static/icon.svg" type="image/svg+xml" />
          <link rel="manifest" href="/static/manifest.webmanifest" />
          <link rel="preload" href="/static/roboto.woff2" as="font" type="font/woff2" crossorigin="" />
          <link rel="stylesheet" href={asset("tokens.css")} id="tokens-css" />
          {sf.href && <link rel="stylesheet" href={sf.href} id="accent-css" />}
          <link rel="stylesheet" href={asset("app.css")} />
          <script src="/static/htmx.min.js" defer></script>
          <script src={asset("app.js")} defer></script>
        </head>
        <body hx-boost="true" data-signed-in={user ? "1" : "0"}>
          <div class={large ? "shell folding" : "shell"}>
            {!p.bare && (
              <header class={large ? "top-bar large" : "top-bar"}>
                {p.back && (
                  <a class="icon-btn nav-icon" href={p.back} aria-label={p.close ? t("close") : t("back")}>
                    <Icon d={p.close ? icons.close : icons.arrowBack} />
                  </a>
                )}
                {large ? (
                  <span class="top-small" aria-hidden="true">
                    <span class="top-small-title">{p.title}</span>
                    {p.subtitle && <span class="top-small-sub">{p.subtitle}</span>}
                  </span>
                ) : (
                  <h1 class="top-title">{p.title}</h1>
                )}
                <div class="top-actions">{p.actions}</div>
              </header>
            )}
            {large && (
              <div class="top-big">
                <h1 class="top-big-title">{p.title}</h1>
                {p.subtitle && <p class="top-big-sub">{p.subtitle}</p>}
              </div>
            )}
            <main id="main" data-ledger={p.ledger ?? ""} data-page={p.nav ?? ""}>
              {p.children}
            </main>
          </div>
          {p.fab && (
            <a class={p.fab.small ? "fab small" : "fab"} href={p.fab.href} title={p.fab.label}>
              <Icon d={p.fab.icon ?? icons.add} />
              <span class="fab-label">{p.fab.label}</span>
            </a>
          )}
          {/* app.js says here when a tap could not reach the server, with Try again. */}
          <div id="snackbar" role="status" aria-live="polite" data-offline={t("error.offline")} data-failed={t("error.failed")} data-retry={t("retry")}></div>
        </body>
      </html>
    </>
  );
}

/** "A" for "Anna"; with `letters` 2, "ST" for "Ski trip". Emoji and accents stay whole. */
export function initials(name: string, letters = 1): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return words
    .slice(0, letters)
    .map((w) => String.fromCodePoint(w.codePointAt(0)!))
    .join("")
    .toUpperCase();
}

export type AvatarSize = 24 | 26 | 32 | 36 | 40 | 44 | 48 | 56 | 72 | 80;

/**
 * Initials on a Material shape in a tonal colour, both picked from `id` (the name by default) the
 * way the app picks them, so a person or ledger looks the same in both.
 */
export function Avatar({ name, id, size = 40, letters = 1, tone }: { name: string; id?: string; size?: AvatarSize; letters?: number; tone?: string }) {
  const key = id ?? name;
  return (
    <span class={`avatar av-${size} ${shapeClass(avatarShape(key))} tone-${tone ?? avatarTone(key)}`} aria-hidden="true">
      {initials(name, letters)}
    </span>
  );
}

/**
 * A person to pick (the app's AvatarToggle): their initial on a grey circle that turns into their
 * shape in the primary colour when chosen, with a check, and their name below.
 */
export function AvatarToggle(p: { name: string; label: string; input: "radio" | "checkbox"; field: string; value: string; checked: boolean; fixed?: boolean }) {
  // The input sits before its label, not in it, so CSS can count the chosen ones with ~.
  const id = `${p.field}-${p.value}`;
  return (
    <>
      <input class="toggle-input" id={id} type={p.input} name={p.field} value={p.value} checked={p.checked} disabled={p.fixed} />
      <label class="avatar-toggle" for={id}>
        <span class="toggle-face">
          <span class={`toggle-shape ${shapeClass(avatarShape(p.name))}`} aria-hidden="true"></span>
          <span class="toggle-initial" aria-hidden="true">
            {initials(p.name)}
          </span>
          <span class="toggle-check" aria-hidden="true">
            <Icon d={mi.check} size={16} />
          </span>
        </span>
        <span class="toggle-name">{p.label}</span>
      </label>
    </>
  );
}

/** An emoji or icon on a tonal Material shape, for entry kinds and categories. */
export function Badge({ shape, tone, size = 44, children }: { shape: ShapeName; tone: string; size?: 32 | 40 | 44 | 48 | 56 | 64; children?: Child }) {
  return (
    <span class={`badge av-${size} ${shapeClass(shape)} tone-${tone}`} aria-hidden="true">
      {children}
    </span>
  );
}

/** A tone for an amount: green when it comes back to you, red when you owe, grey at zero. */
export const moneyTone = (amount: number) => (amount > 0 ? "pos" : amount < 0 ? "neg" : "zero");

/** A pill in the money colours. */
export function MoneyPill({ text, amount, small }: { text: string; amount: number; small?: boolean }) {
  return <span class={`pill ${moneyTone(amount)}${small ? " small" : ""}`}>{text}</span>;
}

/** A balance on the right of a row: the amount in a pill, "you get" or "you owe" below. */
export function BalanceEnd({ amount, currency, locale, t }: { amount: number; currency: string; locale: Locale; t: T }) {
  return (
    <span class="li-end balance-badge">
      <MoneyPill text={amount === 0 ? "✓" : format(Math.abs(amount), currency, locale)} amount={amount} />
      <span class="caption">{t(amount > 0 ? "bal.get" : amount < 0 ? "bal.owe" : "bal.zero")}</span>
    </span>
  );
}

export function Money({ amount, currency, locale, signed }: { amount: number; currency: string; locale: Locale; signed?: boolean }) {
  const cls = !signed ? "amount" : `amount ${moneyTone(amount)}`;
  const s = signed && amount > 0 ? "+" + format(amount, currency, locale) : format(amount, currency, locale);
  return <span class={cls}>{s}</span>;
}

/** "+€12.00" or "-€3.00": a change to a balance, with its sign. */
export const signedMoney = (amount: number, currency: string, locale: Locale) =>
  (amount > 0 ? "+" : "") + format(amount, currency, locale);

/**
 * The big coloured card at the top of a screen, with two Material shapes as decoration in the
 * corner. `tone` is a container role: primary, pos, neg or zero.
 */
export function HeroCard({ tone, children, class: cls, deco = "softburst" }: { tone: string; children?: Child; class?: string; deco?: string }) {
  return (
    <section class={`hero tone-${tone}${cls ? " " + cls : ""}`}>
      <span class={`hero-deco sh-${deco}`} aria-hidden="true"></span>
      <span class="hero-deco small sh-clover4leaf" aria-hidden="true"></span>
      {children}
    </section>
  );
}

/** A small rounded chip on a hero card: an icon or nothing, and a short text. */
export function HeroChip({ icon, children }: { icon?: string; children?: Child }) {
  return (
    <span class="hero-chip">
      {icon && <Icon d={icon} size={14} />}
      {children}
    </span>
  );
}

/** The app's SectionHeader: a title in the primary colour, with something at its end (a count). */
export function SectionHeader({ children, id, end }: { children?: Child; id?: string; end?: Child }) {
  if (end)
    return (
      <h2 class="section-header with-end" id={id}>
        <span class="grow">{children}</span>
        {end}
      </h2>
    );
  return (
    <h2 class="section-header" id={id}>
      {children}
    </h2>
  );
}

export function Notice({ kind, children }: { kind: "error" | "info" | "ok"; children?: Child }) {
  return (
    <div class={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      <Icon d={kind === "error" ? icons.errorOutline : kind === "ok" ? icons.check : icons.info} />
      <span class="notice-text">{children}</span>
    </div>
  );
}

/**
 * An empty list as a small composition of Material shapes around an icon, a title, a sentence and
 * the one next step as a filled button (the app's IllustratedEmpty).
 */
export function Empty({ icon, title, text, action, children }: { icon: string; title?: string; text: string; action?: { href: string; label: string; id?: string }; children?: Child }) {
  return (
    <div class="empty-state">
      <span class="empty-art" aria-hidden="true">
        <span class="empty-clover sh-clover4leaf"></span>
        <span class="empty-sun sh-sunny"></span>
        <span class="empty-dot"></span>
        <span class="empty-cookie sh-cookie12sided">
          <Icon d={icon} size={44} />
        </span>
      </span>
      {title && <h2 class="empty-title">{title}</h2>}
      <p class="empty-text">{text}</p>
      {action && (
        <a class="btn filled empty-action" href={action.href} id={action.id}>
          {action.label}
        </a>
      )}
      {children}
    </div>
  );
}

export function relTime(iso: string, locale: Locale): string {
  const diff = (Date.parse(iso) - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString(locale === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** A date as the app writes it in forms and cards: "Nov 28, 2026" or "28 nov 2026". */
export function mediumDate(date: string, locale: Locale): string {
  const d = new Date(date.slice(0, 10) + "T12:00:00");
  return d.toLocaleDateString(locale === "nl" ? "nl-NL" : "en-US", { day: "numeric", month: "short", year: "numeric" });
}

/** A moment as the app writes it: "Nov 28, 2026, 12:00 PM" or "28 nov 2026 12:00". */
export function mediumDateTime(iso: string, locale: Locale): string {
  const d = new Date(iso);
  const s = d.toLocaleString(locale === "nl" ? "nl-NL" : "en-US", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  // A narrow no-break space before AM or PM, as Android writes it, so "12:00 PM" never splits.
  return s.replace(/ ([AP]M)$/, "\u202f$1");
}

/** "Today", "Yesterday" or "Saturday 14 November", with the year when it isn't this one. */
export function dateLabel(date: string, locale: Locale, t?: T): string {
  const now = today();
  if (t && date === now) return t("date.today");
  const y = new Date(now + "T12:00:00");
  y.setDate(y.getDate() - 1);
  if (t && date === today(y)) return t("date.yesterday");
  const d = new Date(date + "T12:00:00");
  const sameYear = date.slice(0, 4) === now.slice(0, 4);
  const s = d.toLocaleDateString(locale === "nl" ? "nl-NL" : "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  // "Saturday 14 November", without the comma some engines put after the weekday.
  const out = s.replace(/^([^\s,]+),/, "$1");
  return out.charAt(0).toUpperCase() + out.slice(1);
}
