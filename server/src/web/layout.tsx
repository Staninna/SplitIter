/** @jsxImportSource hono/jsx */
// The page shell and small shared pieces of the website, Material 3 Expressive.

import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import type { Locale, T } from "../i18n";
import { format } from "../money";
import type { User } from "../store";

export interface PageProps {
  t: T;
  locale: Locale;
  title: string;
  user?: User | null;
  back?: string;
  nav?: "home" | "new" | "me" | "admin" | null;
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
  edit: "M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z",
  copy: "M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2m0 16H8V7h11z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
  repeat: "M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z",
  photo: "M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2M8.5 13.5l2.5 3 3.5-4.5 4.5 6H5z",
  people: "M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6m-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6m0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13m8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5",
  logout: "M10 17v-3H3v-4h7V7l5 5zm2-15h7a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2h-7v-2h7V4h-7z",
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
  return (
    <>
      {raw("<!doctype html>")}
      <html lang={p.locale}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          <meta name="theme-color" content="#186b53" />
          <title>{p.title === t("app") ? t("app") : `${p.title} · ${t("app")}`}</title>
          <link rel="icon" href="/static/icon.svg" type="image/svg+xml" />
          <link rel="manifest" href="/static/manifest.webmanifest" />
          <link rel="stylesheet" href="/static/tokens.css" />
          <link rel="stylesheet" href="/static/app.css" />
          <script src="/static/htmx.min.js" defer></script>
          <script src="/static/app.js" defer></script>
        </head>
        <body hx-boost="true" data-signed-in={user ? "1" : "0"}>
          {user && p.nav !== null && (
            <nav class="nav" aria-label="Main">
              <div class="nav-brand" aria-hidden="true">
                <img src="/static/icon.svg" width="40" height="40" alt="" />
              </div>
              <NavItem href="/" label={t("nav.home")} icon={icons.home} active={p.nav === "home"} />
              <NavItem href="/new" label={t("nav.new")} icon={icons.add} active={p.nav === "new"} />
              <NavItem href="/me" label={t("nav.me")} icon={icons.me} active={p.nav === "me"} />
              {user.admin && <NavItem href="/admin" label={t("nav.admin")} icon={icons.admin} active={p.nav === "admin"} />}
            </nav>
          )}
          <div class={user && p.nav !== null ? "shell with-nav" : "shell"}>
            <header class="top-bar">
              {p.back && (
                <a class="icon-btn" href={p.back} aria-label={t("back")}>
                  <Icon d={icons.back} />
                </a>
              )}
              <h1 class="top-title">{p.title}</h1>
              <div class="top-actions">{p.actions}</div>
            </header>
            <main id="main" data-ledger={p.ledger ?? ""} data-page={p.nav ?? ""}>
              {p.children}
            </main>
          </div>
          {p.fab && (
            <a class="fab" href={p.fab.href}>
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

/** A balance shown as text with the money colours. */
export function Balance({ amount, currency, locale, t, big }: { amount: number; currency: string; locale: Locale; t: T; big?: boolean }) {
  const cls = amount > 0 ? "money pos" : amount < 0 ? "money neg" : "money zero";
  const text =
    amount > 0
      ? t("balance.plus", { amount: format(amount, currency, locale) })
      : amount < 0
        ? t("balance.minus", { amount: format(-amount, currency, locale) })
        : t("balance.zero");
  return <span class={big ? cls + " big" : cls}>{text}</span>;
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

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase() ?? "")
    .join("");
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return (
    <span class="avatar" style={`--hue:${h}`} aria-hidden="true">
      {initials || "?"}
    </span>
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
