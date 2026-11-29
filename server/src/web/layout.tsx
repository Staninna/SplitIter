/** @jsxImportSource hono/jsx */
// The page shell and small shared pieces of the website, Material 3 Expressive.

import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import type { Locale, T } from "../i18n";
import { format } from "../money";
import type { User } from "../store";
import { surfaces } from "../theme";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
  /** The signed-in device's accent colour (six hex digits), or null for the default theme. */
  accent?: string | null;
  back?: string;
  /** Show a close icon instead of the back arrow, for full-screen forms. */
  close?: boolean;
  /** No top app bar; the page shows its own heading (the welcome pages). */
  bare?: boolean;
  /** The active navigation destination; null hides the navigation bar (full-screen forms). */
  nav?: "home" | "me" | "admin" | null;
  fab?: { href: string; label: string; icon?: string } | null;
  ledger?: string;
  children?: Child;
  actions?: Child;
}

export const icons = {
  home: "M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z",
  add: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z",
  me: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m0 2c-4 0-8 2-8 5v1h16v-1c0-3-4-5-8-5",
  admin: "M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5zm-1 14-4-4 1.4-1.4 2.6 2.6 5.6-5.6L18 9z",
  back: "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z",
  close: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
  edit: "M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z",
  copy: "M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2m0 16H8V7h11z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
  repeat: "M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z",
  photo: "M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2M8.5 13.5l2.5 3 3.5-4.5 4.5 6H5z",
  people: "M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6m-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6m0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13m8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5",
  logout: "M10 17v-3H3v-4h7V7l5 5zm2-15h7a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2h-7v-2h7V4h-7z",
  chevron: "M10 6 8.6 7.4 13.2 12l-4.6 4.6L10 18l6-6z",
  arrow: "M12 4l-1.4 1.4 5.6 5.6H4v2h12.2l-5.6 5.6L12 20l8-8z",
  swap: "M7 11l-4 4 4 4v-3h7v-2H7zm14-2-4-4v3h-7v2h7v3z",
  paid: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m-2 15-5-5 1.4-1.4 3.6 3.6 7.6-7.6L19 8z",
  income: "M20 5.4 18.6 4 7 15.6V9H5v10h10v-2H8.4z",
  shapes: "M12 2 6.5 11h11zm5.5 11a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M3 21.5h8v-8H3z",
  receipt:
    "M18 17H6v-2h12zm0-4H6v-2h12zm0-4H6V7h12zM3 22l1.5-1.5L6 22l1.5-1.5L9 22l1.5-1.5L12 22l1.5-1.5L15 22l1.5-1.5L18 22l1.5-1.5L21 22V2l-1.5 1.5L18 2l-1.5 1.5L15 2l-1.5 1.5L12 2l-1.5 1.5L9 2 7.5 3.5 6 2 4.5 3.5 3 2z",
  palette:
    "M12 3a9 9 0 0 0 0 18c.8 0 1.5-.7 1.5-1.5 0-.4-.2-.7-.4-1-.2-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16c2.8 0 5-2.2 5-5 0-4.4-4-8-9-8m-5.5 9a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3m3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3m5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3m3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3",
  bell: "M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2m6-6v-5c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1z",
  device: "M17 1H7a2 2 0 0 0-2 2v18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V3a2 2 0 0 0-2-2m0 18H7V5h10z",
  key: "M12.7 10A6 6 0 1 0 7 18a6 6 0 0 0 5.7-4H17v4h4v-4h2v-4zM7 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4",
  link: "M3.9 12c0-1.7 1.4-3.1 3.1-3.1h4V7H7a5 5 0 0 0 0 10h4v-1.9H7c-1.7 0-3.1-1.4-3.1-3.1M8 13h8v-2H8zm9-6h-4v1.9h4c1.7 0 3.1 1.4 3.1 3.1s-1.4 3.1-3.1 3.1h-4V17h4a5 5 0 0 0 0-10",
  download: "M19 9h-4V3H9v6H5l7 7zM5 18v2h14v-2z",
  personAdd: "M15 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m-9-2V7H4v3H1v2h3v3h2v-3h3v-2zm9 4c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4",
  info: "M11 7h2v2h-2zm0 4h2v6h-2zm1-9a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16",
  tag: "M21.4 11.6 12.4 2.6A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7c0 .6.2 1.1.6 1.4l9 9c.4.4.9.6 1.4.6s1-.2 1.4-.6l7-7c.4-.4.6-.9.6-1.4s-.2-1.1-.6-1.4M5.5 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3",
  settings:
    "M19.1 12.9a7 7 0 0 0 0-1.8l2-1.5-2-3.4-2.3.9a7 7 0 0 0-1.6-.9L14.9 4h-3.8l-.3 2.2a7 7 0 0 0-1.6.9l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 1.8l-2 1.5 2 3.4 2.3-.9c.5.4 1 .7 1.6.9l.3 2.2h3.8l.3-2.2c.6-.2 1.1-.5 1.6-.9l2.3.9 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7",
  delete: "M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z",
  archive: "M20.5 5.2 19.2 3.6A1.5 1.5 0 0 0 18 3H6c-.5 0-.9.2-1.2.6L3.5 5.2c-.3.3-.5.8-.5 1.3V19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.5c0-.5-.2-1-.5-1.3M12 17.5 6.5 12H10v-2h4v2h3.5zM5.1 5l.8-1h12l.9 1z",
  history:
    "M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.1 4.9l-1.4 1.4A9 9 0 1 0 13 3m-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z",
};

export const Icon = ({ d, size = 24 }: { d: string; size?: number }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

function NavItem({ href, label, icon, active }: { href: string; label: string; icon: string; active: boolean }) {
  return (
    <a href={href} class={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined}>
      <span class="nav-pill">
        <Icon d={icon} />
      </span>
      <span class="nav-label">{label}</span>
    </a>
  );
}

export function Page(p: PageProps) {
  const { t, user } = p;
  const nav = !!user && p.nav !== null && p.nav !== undefined;
  const sf = surfaces(p.accent ?? null);
  const bodyClass = [nav ? "has-nav" : "", p.fab ? "has-fab" : ""].filter(Boolean).join(" ");
  return (
    <>
      {raw("<!doctype html>")}
      <html lang={p.locale}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          <meta name="theme-color" media="(prefers-color-scheme: light)" content={sf.light} />
          <meta name="theme-color" media="(prefers-color-scheme: dark)" content={sf.dark} />
          <title>{p.title === t("app") ? t("app") : `${p.title} · ${t("app")}`}</title>
          <link rel="icon" href="/static/icon.svg" type="image/svg+xml" />
          <link rel="manifest" href="/static/manifest.webmanifest" />
          <link rel="stylesheet" href={asset("tokens.css")} id="tokens-css" />
          {p.accent && <link rel="stylesheet" href={`/theme/${p.accent}.css`} id="accent-css" />}
          <link rel="stylesheet" href={asset("app.css")} />
          <script src="/static/htmx.min.js" defer></script>
          <script src={asset("app.js")} defer></script>
        </head>
        <body hx-boost="true" data-signed-in={user ? "1" : "0"} class={bodyClass || undefined}>
          {nav && (
            <nav class="nav" aria-label="Main">
              <div class="nav-brand" aria-hidden="true">
                <img src="/static/icon.svg" width="40" height="40" alt="" />
              </div>
              <NavItem href="/" label={t("nav.home")} icon={icons.home} active={p.nav === "home"} />
              <NavItem href="/me" label={t("nav.me")} icon={icons.me} active={p.nav === "me"} />
              {user!.admin && <NavItem href="/admin" label={t("nav.admin")} icon={icons.admin} active={p.nav === "admin"} />}
            </nav>
          )}
          <div class={nav ? "shell with-nav" : "shell"}>
            {!p.bare && (
              <header class="top-bar">
                {p.back && (
                  <a class="icon-btn" href={p.back} aria-label={p.close ? t("close") : t("back")}>
                    <Icon d={p.close ? icons.close : icons.back} />
                  </a>
                )}
                <h1 class="top-title">{p.title}</h1>
                <div class="top-actions">{p.actions}</div>
              </header>
            )}
            <main id="main" data-ledger={p.ledger ?? ""} data-page={p.nav ?? ""}>
              {p.children}
            </main>
          </div>
          {p.fab && (
            <a class="fab" href={p.fab.href} title={p.fab.label}>
              <Icon d={p.fab.icon ?? icons.add} />
              <span>{p.fab.label}</span>
            </a>
          )}
          <div id="snackbar" role="status" aria-live="polite"></div>
        </body>
      </html>
    </>
  );
}

/** A balance as the trailing part of a list item: the amount, with what it means under it. */
export function BalanceEnd({ amount, currency, locale, t }: { amount: number; currency: string; locale: Locale; t: T }) {
  const tone = amount > 0 ? "pos" : amount < 0 ? "neg" : "zero";
  return (
    <span class="li-end">
      <span class={`amount li-amount ${tone}`}>{format(Math.abs(amount), currency, locale)}</span>
      <span class="li-meta">{t(amount > 0 ? "bal.get" : amount < 0 ? "bal.owe" : "bal.zero")}</span>
    </span>
  );
}

export function Money({ amount, currency, locale, signed }: { amount: number; currency: string; locale: Locale; signed?: boolean }) {
  const cls = !signed ? "amount" : amount > 0 ? "amount pos" : amount < 0 ? "amount neg" : "amount zero";
  const s = signed && amount > 0 ? "+" + format(amount, currency, locale) : format(amount, currency, locale);
  return <span class={cls}>{s}</span>;
}

export function Notice({ kind, children }: { kind: "error" | "info" | "ok"; children?: Child }) {
  return (
    <div class={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

/** Initials on a colour picked from the name; `square` is the shape for groups. */
export function Avatar({ name, square, size }: { name: string; square?: boolean; size?: "l" }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase() ?? "")
    .join("");
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) % 360;
  const cls = ["avatar", `hue-${h % 8}`, square ? "square" : "", size === "l" ? "large" : ""].filter(Boolean).join(" ");
  return (
    <span class={cls} aria-hidden="true">
      {initials || "?"}
    </span>
  );
}

/** A centred empty state: an icon in an expressive shape, a title and a line of text. */
export function Empty({ icon, title, text, children }: { icon: string; title?: string; text: string; children?: Child }) {
  return (
    <div class="empty-state">
      <span class="empty-shape" aria-hidden="true">
        <Icon d={icon} size={36} />
      </span>
      {title && <h2 class="empty-title">{title}</h2>}
      <p class="empty-text">{text}</p>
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

export function dateLabel(date: string, locale: Locale): string {
  const d = new Date(date + "T12:00:00");
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(locale === "nl" ? "nl-NL" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
