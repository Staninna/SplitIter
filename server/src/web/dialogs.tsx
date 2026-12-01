/** @jsxImportSource hono/jsx */
// The app's dialogs, sheets and menus on the website (components/Dialogs.kt, LinkDialog.kt and
// the overflow menus). A page draws one when its address says so (`?dialog=...`), so every dialog
// has an address: a link opens it, the scrim and Cancel lead back to the page without it, and its
// form posts where the page's own forms post. No script needed; a boosted link swaps it in.

import type { Child } from "hono/jsx";
import type { Locale, T } from "../i18n";
import { Badge, Icon, icons } from "./layout";
import { avatarShape, avatarTone } from "./shapes";

/** The page's address without the dialog and what only the dialog used. */
export function closeHref(url: string, drop: string[] = []): string {
  const u = new URL(url, "http://x");
  for (const k of ["dialog", "ok", "err", ...drop]) u.searchParams.delete(k);
  return u.pathname + (u.search || "");
}

/** The page's address with a dialog open (and its own parameters). */
export function openHref(url: string, dialog: string, params: Record<string, string> = {}): string {
  const u = new URL(url, "http://x");
  for (const k of ["ok", "err"]) u.searchParams.delete(k);
  u.searchParams.set("dialog", dialog);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.pathname + u.search;
}

/**
 * The scrim over the page: tapping it closes, as in the app. A dialog dims the page as a platform
 * dialog window does (60 % black); a sheet uses the lighter scrim colour.
 */
function Scrim({ close, t, dim }: { close: string; t: T; dim?: boolean }) {
  return <a class={dim ? "scrim dim" : "scrim"} href={close} aria-label={t("cancel")} tabindex={-1}></a>;
}

/** The app's DialogIcon: a 56 px cookie with the icon, red for something that can't be undone. */
export function DialogIcon({ icon, destructive }: { icon: string; destructive?: boolean }) {
  return (
    <span class="dialog-icon">
      <Badge shape="cookie9Sided" tone={destructive ? "neg" : "secondary"} size={56}>
        <Icon d={icon} />
      </Badge>
    </span>
  );
}

/**
 * An AlertDialog: icon, title, text or fields, and buttons at the end. `lead` takes the icon's
 * place for something else on top (the colour being picked); the title centres under either.
 */
export function Dialog(p: { t: T; close: string; icon?: string; lead?: Child; destructive?: boolean; title: string; id?: string; children?: Child; class?: string }) {
  return (
    <div class="dialog-layer">
      <Scrim close={p.close} t={p.t} dim />
      <div class={`dialog${p.class ? " " + p.class : ""}`} role="dialog" aria-modal="true" aria-labelledby="dialog-title" id={p.id}>
        {p.icon && <DialogIcon icon={p.icon} destructive={p.destructive} />}
        {p.lead && <span class="dialog-icon">{p.lead}</span>}
        <h2 class={p.icon || p.lead ? "dialog-title centred" : "dialog-title"} id="dialog-title">
          {p.title}
        </h2>
        {p.children}
      </div>
    </div>
  );
}

/** The buttons of a dialog: Cancel (back to the page) and the confirm button of its form. */
export function DialogActions({ t, close, confirm, destructive, form, disabled, cancel }: { t: T; close: string; confirm?: string; destructive?: boolean; form?: string; disabled?: boolean; cancel?: string }) {
  return (
    <div class="dialog-actions">
      <a class="btn text" href={close}>
        {cancel ?? t("cancel")}
      </a>
      {confirm && (
        <button class={destructive ? "btn filled danger" : "btn filled"} type="submit" form={form} disabled={disabled}>
          {confirm}
        </button>
      )}
    </div>
  );
}

/** The app's ConfirmDialog: posts `action` with `fields` when confirmed. */
export function ConfirmDialog(p: {
  t: T;
  close: string;
  icon?: string;
  destructive?: boolean;
  title: string;
  text?: string;
  confirm: string;
  action: string;
  fields?: Record<string, string>;
  boost?: boolean;
  /** The dismiss button's words, when "Cancel" would read as the action itself. */
  cancel?: string;
  /** More under the text, such as a warning. */
  children?: Child;
}) {
  return (
    <Dialog t={p.t} close={p.close} icon={p.icon} destructive={p.destructive} title={p.title}>
      {p.text && <p class="dialog-text">{p.text}</p>}
      {p.children}
      <form method="post" action={p.action} id="dialog-form" hx-boost={p.boost === false ? "false" : undefined}>
        {Object.entries(p.fields ?? {}).map(([k, v]) => (
          <input type="hidden" name={k} value={v} />
        ))}
      </form>
      <DialogActions t={p.t} close={p.close} confirm={p.confirm} destructive={p.destructive} form="dialog-form" cancel={p.cancel} />
    </Dialog>
  );
}

/** The app's TextInputDialog: one outlined field, OK and Cancel. */
export function TextInputDialog(p: {
  t: T;
  close: string;
  icon?: string;
  title: string;
  label: string;
  name: string;
  value: string;
  action: string;
  fields?: Record<string, string>;
  maxlength?: number;
  supporting?: string;
  error?: string;
  allowBlank?: boolean;
  type?: string;
  /** Typed as it is: no capital first letter, no spelling fixes (a username). */
  verbatim?: boolean;
  /** The confirm button's label; OK when not given. */
  confirm?: string;
}) {
  return (
    <Dialog t={p.t} close={p.close} icon={p.icon ?? icons.edit} title={p.title}>
      <form method="post" action={p.action} id="dialog-form" class="dialog-fields" autocomplete="off">
        {Object.entries(p.fields ?? {}).map(([k, v]) => (
          <input type="hidden" name={k} value={v} />
        ))}
        <label class={p.error ? "field invalid" : "field"}>
          <span>{p.label}</span>
          <input
            type={p.type ?? "text"}
            name={p.name}
            value={p.value}
            maxlength={p.maxlength ?? 60}
            required={!p.allowBlank}
            autofocus
            autocapitalize={p.verbatim ? "none" : undefined}
            spellcheck={p.verbatim ? false : undefined}
          />
          {(p.error || p.supporting) && <small class="supporting">{p.error ?? p.supporting}</small>}
        </label>
      </form>
      <DialogActions t={p.t} close={p.close} confirm={p.confirm ?? p.t("ok")} form="dialog-form" />
    </Dialog>
  );
}

/**
 * The app's LinkDialog: a centred title, the QR code on a white card, what the link is for, the
 * link itself on a tonal surface (wrapping, as the app's text does), Copy and Share, and Close.
 * An invite also has Send invite under them (`send`, the address of that dialog).
 */
export function LinkDialog({ t, close, title, explain, url, qr, send }: { t: T; close: string; title: string; explain: string; url: string; qr: string; send?: string }) {
  return (
    <Dialog t={t} close={close} title={title} class="link-dialog" id="link">
      <div class="link-body">
        <div class="qr-card" dangerouslySetInnerHTML={{ __html: qr }} />
        <p class="dialog-text centred">{explain}</p>
        <textarea class="link-url" readonly rows={1} aria-label={title} spellcheck={false}>
          {url}
        </textarea>
        <div class="link-buttons">
          <button class="btn tonal" type="button" data-copy={url} data-copied={t("link.copied")}>
            <Icon d={icons.contentCopy} size={18} />
            {t("copy")}
          </button>
          <button class="btn tonal" type="button" data-share={url} data-title={title}>
            <Icon d={icons.share} size={18} />
            {t("share")}
          </button>
        </div>
        {send && (
          <a class="btn filled" href={send} id="link-send">
            <Icon d={icons.send} size={18} />
            {t("invite.send")}
          </a>
        )}
      </div>
      <div class="dialog-actions">
        <a class="btn filled" href={close}>
          {t("close")}
        </a>
      </div>
    </Dialog>
  );
}

/**
 * The app's modal bottom sheet: a title in headline type over its content. `under` draws it as it
 * stays under a dialog the sheet opened (the app keeps it open): inert, and not a layer that takes
 * the keyboard or Escape.
 */
export function Sheet({ t, close, title, children, under }: { t: T; close: string; title: string; children?: Child; under?: boolean }) {
  return (
    <div class={under ? "under-layer sheet-layer" : "dialog-layer sheet-layer"} inert={under} aria-hidden={under ? "true" : undefined}>
      <Scrim close={close} t={t} />
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <span class="sheet-handle" aria-hidden="true"></span>
        <h2 class="sheet-title" id="sheet-title">
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon: string;
  /** A link to follow, or a form to post. */
  href?: string;
  post?: { action: string; fields?: Record<string, string>; boost?: boolean };
  destructive?: boolean;
  disabled?: boolean;
  /** A file to download rather than a page. */
  download?: boolean;
}

/**
 * The app's overflow menu (a DropdownMenu): opened by the ⋮ button it sits under. Without `anchor`
 * it hangs under the top bar's button; `anchor` is the ID of the ⋮ button lower down that opened
 * it, and app.js places the menu at that button, below it or above it when there is no room.
 */
export function Menu({ t, close, items, anchor }: { t: T; close: string; items: MenuItem[]; anchor?: string }) {
  return (
    <div class="dialog-layer menu-layer">
      <a class="scrim clear" href={close} aria-label={t("close")} tabindex={-1}></a>
      <div class={anchor ? "dropdown anchored" : "dropdown"} role="menu" data-anchor={anchor}>
        {items.map((m) => {
          const cls = `dropdown-item${m.destructive ? " danger" : ""}`;
          const body = (
            <>
              <Icon d={m.icon} />
              <span>{m.label}</span>
            </>
          );
          if (m.post)
            return (
              <form method="post" action={m.post.action} hx-boost={m.post.boost === false ? "false" : undefined}>
                {Object.entries(m.post.fields ?? {}).map(([k, v]) => (
                  <input type="hidden" name={k} value={v} />
                ))}
                <button class={cls} type="submit" role="menuitem" disabled={m.disabled}>
                  {body}
                </button>
              </form>
            );
          if (m.disabled)
            return (
              <span class={cls + " disabled"} role="menuitem" aria-disabled="true">
                {body}
              </span>
            );
          return (
            <a class={cls} href={m.href} role="menuitem" download={m.download ? "" : undefined} hx-boost={m.download ? "false" : undefined}>
              {body}
            </a>
          );
        })}
      </div>
    </div>
  );
}

// ---- the currency picker (Pickers.kt CurrencyDialog) -------------------------------------------------

/** The common European currencies first, as the app lists them, then every other code. */
const COMMON = ["EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "JPY"];
const ALL = [...COMMON, ...Intl.supportedValuesOf("currency").filter((c) => !COMMON.includes(c))];
const listed = new Map<Locale, { code: string; symbol: string; name: string }[]>();

/** Every currency with its symbol and name in the reader's language. */
export function currencyList(locale: Locale) {
  let l = listed.get(locale);
  if (!l) {
    const tag = locale === "nl" ? "nl-NL" : "en-US";
    const names = new Intl.DisplayNames([tag], { type: "currency" });
    l = ALL.map((code) => {
      const parts = new Intl.NumberFormat(tag, { style: "currency", currency: code }).formatToParts(0);
      return { code, symbol: (parts.find((p) => p.type === "currency")?.value ?? code).slice(0, 3), name: names.of(code) ?? code };
    });
    listed.set(locale, l);
  }
  return l;
}

/**
 * Pick currency: a search field over the list, each currency its symbol on its shape, its code and
 * its name. A currency is a link to the page with `currency=` set; on a form being filled in, app.js
 * sets it in place instead. Without script the search is a form that filters on the server.
 */
export function CurrencyDialog({ t, locale, here }: { t: T; locale: Locale; here: string }) {
  const u = new URL(here, "http://x");
  const q = (u.searchParams.get("q") ?? "").trim().toLowerCase();
  const close = closeHref(here, ["q"]);
  const pick = (code: string) => {
    const p = new URL(close, "http://x");
    p.searchParams.set("currency", code);
    return p.pathname + p.search;
  };
  const shown = currencyList(locale).filter((c) => !q || c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
  return (
    <Dialog t={t} close={close} title={t("pick.currency")} class="currency-dialog">
      <form method="get" action={u.pathname} class="currency-search" role="search">
        {[...u.searchParams].filter(([k]) => k !== "q").map(([k, v]) => (
          <input type="hidden" name={k} value={v} />
        ))}
        <label class="search-field">
          <Icon d={icons.search} />
          <input type="search" name="q" value={q} placeholder={t("search")} aria-label={t("search")} autocomplete="off" />
        </label>
      </form>
      <div class="currency-list">
        {shown.map((c) => (
          <a class="currency-option" href={pick(c.code)} data-pick={c.code} data-search={`${c.code} ${c.name}`.toLowerCase()}>
            <Badge shape={avatarShape(c.code)} tone={avatarTone(c.code)} size={40}>
              {c.symbol}
            </Badge>
            <span class="li-main">
              <span class="li-title">{c.code}</span>
              <span class="li-sub">{c.name}</span>
            </span>
          </a>
        ))}
      </div>
      <div class="dialog-actions">
        <a class="btn text" href={close}>
          {t("cancel")}
        </a>
      </div>
    </Dialog>
  );
}

/** The currency as the app's tonal pill with a drop-down arrow; it opens the picker. */
export function CurrencyPill({ t, here, value }: { t: T; here: string; value: string }) {
  return (
    <a class="btn tonal currency-pill" href={openHref(here, "currency")} aria-label={`${t("pick.currency")}: ${value}`}>
      <span class="currency-code">{value}</span>
      <Icon d={icons.arrowDropDown} />
    </a>
  );
}

/** The tricky parts that have an (i), each with a title and one sentence (`hint.<key>`). */
export const HINTS = ["split", "rule", "balances", "delete", "waiting"] as const;
export type HintKey = (typeof HINTS)[number];
export const isHint = (k: string | undefined): k is HintKey => (HINTS as readonly string[]).includes(k ?? "");

/** The app's InfoHint button: the Info icon, opening the hint's dialog on this page. */
export function HintButton({ t, here, hint, class: cls }: { t: T; here: string; hint: HintKey; class?: string }) {
  return (
    <a class={cls ? `icon-btn hint-btn ${cls}` : "icon-btn hint-btn"} href={openHref(here, "hint", { h: hint })} aria-label={t("hint.more")} title={t("hint.more")} data-hint={hint}>
      <Icon d={icons.info} size={20} />
    </a>
  );
}

/** The InfoHint's dialog: the Info icon, the title, the sentence and OK. */
export function HintDialog({ t, close, hint }: { t: T; close: string; hint: HintKey }) {
  return (
    <Dialog t={t} close={close} icon={icons.info} title={t(`hint.${hint}.title`)} class="hint-dialog">
      <p class="dialog-text">{t(`hint.${hint}`)}</p>
      <div class="dialog-actions">
        <a class="btn filled hint-ok" href={close}>
          {t("ok")}
        </a>
      </div>
    </Dialog>
  );
}
