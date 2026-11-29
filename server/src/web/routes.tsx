/** @jsxImportSource hono/jsx */
// Website routes: sign-in, pairing, home, new ledger, profile and admin. Ledger pages live in
// ledger.tsx. Forms post here; handlers append events through the same store as the API.

import { Hono, type Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import QRCode from "qrcode";
import { pairingUrl, resetUrl } from "../api";
import { DomainError } from "../domain";
import { COOKIE, clientIp, deviceName, type Env, normIban, prettyIban, rateLimited } from "../http";
import { type T, translator } from "../i18n";
import { isCurrency } from "../money";
import { ledgerSummary, people } from "../present";
import { type Group, newId } from "../store";
import { normAccent, pageTheme } from "../theme";
import { Avatar, BalanceEnd, Empty, Icon, icons, Notice, Page, relTime } from "./layout";
import { ledgerRoutes } from "./ledger";

export type WebCtx = Context<Env>;

export const tr = (c: WebCtx) => translator(c.get("locale"));

/** The props every page shares: texts, locale, the signed-in user and the account's colour. */
export const base = (c: WebCtx) => {
  const user = c.get("user") ?? null;
  return {
    t: tr(c),
    locale: c.get("locale"),
    user,
    theme: pageTheme(user ? c.get("store").colour(user.id) : { mode: "default" }),
  };
};

/** What an empty people picker says: nobody shares a group with you yet. */
export function NobodyToPick({ t }: { t: T }) {
  return (
    <p class="info-line nobody">
      <Icon d={icons.info} size={18} />
      <span>{t("pick.nobody")}</span>
    </p>
  );
}

/** "4 members", or "1 member". */
export const membersText = (t: T, n: number) => (n === 1 ? t("members.one") : t("members", { n }));

/** Accent presets on Me; the first is the default theme, saved as no accent. */
export const ACCENTS = [
  { hex: "1e7a5f", label: "colour.default" },
  { hex: "00838f", label: "colour.teal" },
  { hex: "1e88e5", label: "colour.blue" },
  { hex: "3f51b5", label: "colour.indigo" },
  { hex: "7e57c2", label: "colour.purple" },
  { hex: "d81b60", label: "colour.pink" },
  { hex: "c62828", label: "colour.red" },
  { hex: "ef6c00", label: "colour.orange" },
  { hex: "795548", label: "colour.brown" },
];

/** Redirect after a form post, with an optional message for the next page. */
export function back(c: WebCtx, to: string, msg?: { err?: string; ok?: string }) {
  const u = new URL(to, "http://x");
  if (msg?.err) u.searchParams.set("err", msg.err);
  if (msg?.ok) u.searchParams.set("ok", msg.ok);
  return c.redirect(u.pathname + u.search + u.hash, 303);
}

export function Flash({ c }: { c: WebCtx }) {
  const err = c.req.query("err");
  const ok = c.req.query("ok");
  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}
    </>
  );
}

export const errMsg = (e: unknown) => (e instanceof DomainError ? e.message : "something went wrong");

export async function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#191c1a", light: "#ffffff" } });
}

function signIn(c: WebCtx, token: string) {
  const secure = c.get("config").publicUrl.startsWith("https://");
  setCookie(c, COOKIE, token, { httpOnly: true, secure, sameSite: "Lax", path: "/", maxAge: 400 * 86400 });
}

export const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "ISK", "JPY", "CAD", "AUD", "NZD", "TRY", "THB", "IDR", "MXN", "BRL", "ZAR", "INR", "CNY", "KRW", "SGD"];

export function LinkBox({ url, qr, t }: { url: string; qr: string; t: T }) {
  return (
    <div class="linkbox">
      <div class="qr" dangerouslySetInnerHTML={{ __html: qr }} />
      <div class="row">
        <input class="grow mono" value={url} readonly aria-label="link" />
        <button class="btn tonal" type="button" data-copy={url} data-copied={t("copied")}>
          <Icon d={icons.copy} size={18} /> {t("copy")}
        </button>
      </div>
    </div>
  );
}

/** The admin page with one user's or group's row open, to go back to after an action on it. */
const userRow = (id: string) => (id ? `/admin?open=${encodeURIComponent(id)}#user-${id}` : "/admin");
const groupRow = (id: string) => `/admin?open=${encodeURIComponent(id)}#group-${id}`;

/** One account's groups on the admin page: a chip per group to take them out, and a way in to another. */
function UserGroups({ t, user, groups, mine }: { t: T; user: { id: string; name: string }; groups: Group[]; mine: { id: string; name: string }[] }) {
  const others = groups.filter((g) => !mine.some((m) => m.id === g.id));
  return (
    <div class="stack-tight">
      <span class="field-label">{t("admin.user.groups")}</span>
      <div class="chips">
        {mine.length === 0 && <span class="help">{t("admin.user.nogroups")}</span>}
        {mine.map((g) => (
          <form method="post" action={`/admin/groups/${g.id}`} class="chip-form">
            <input type="hidden" name="action" value="remove" />
            <input type="hidden" name="user" value={user.id} />
            <input type="hidden" name="back" value="users" />
            <button class="chip input" type="submit" title={t("admin.group.remove", { name: user.name, group: g.name })}>
              <span>{g.name}</span>
              <Icon d={icons.close} size={18} />
            </button>
          </form>
        ))}
      </div>
      {others.length > 0 && (
        <form method="post" action="/admin/groups/join" class="row">
          <input type="hidden" name="user" value={user.id} />
          <select name="group" class="grow" aria-label={t("admin.user.addgroup")}>
            {others.map((g) => (
              <option value={g.id}>{g.name}</option>
            ))}
          </select>
          <button class="btn tonal" type="submit">
            {t("admin.user.addgroup")}
          </button>
        </form>
      )}
    </div>
  );
}

function Hero({ title, children }: { title: string; children?: any }) {
  return (
    <section class="welcome">
      <img src="/static/icon.svg" width="88" height="88" alt="" class="welcome-icon" />
      <h1 class="welcome-title">{title}</h1>
      <div class="card welcome-card stack">{children}</div>
    </section>
  );
}

export function web() {
  const app = new Hono<Env>();

  // ---- signed out ---------------------------------------------------------------------------------
  app.get("/login", (c) => {
    if (c.get("user")) return c.redirect("/", 303);
    const t = tr(c);
    return c.html(
      <Page {...base(c)} title={t("login.title")} nav={null} bare>
        <Hero title={t("login.title")}>
          <Flash c={c} />
          <form method="post" action="/login" class="stack" hx-boost="false">
            <label class="field">
              <span>{t("login.email")}</span>
              <input type="email" name="email" autocomplete="username" required autofocus />
            </label>
            <label class="field">
              <span>{t("login.password")}</span>
              <input type="password" name="password" autocomplete="current-password" required />
            </label>
            <button class="btn filled wide" type="submit">
              {t("login.button")}
            </button>
          </form>
          <p class="muted small">{t("login.help")}</p>
        </Hero>
      </Page>,
    );
  });

  app.post("/login", async (c) => {
    const t = tr(c);
    const f = await c.req.formData();
    const email = String(f.get("email") ?? "").trim().toLowerCase();
    if (rateLimited("login:" + clientIp(c), 10) || rateLimited("login:" + email, 10)) return back(c, "/login", { err: t("login.slow") });
    const r = await c.get("store").login(email, String(f.get("password") ?? ""), deviceName(c.req.header("user-agent")));
    if (!r) return back(c, "/login", { err: t("login.wrong") });
    signIn(c, r.token);
    return c.redirect("/", 303);
  });

  app.post("/logout", (c) => {
    const d = c.get("device");
    if (d) c.get("store").revokeDevice(d.id);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.redirect("/login", 303);
  });

  app.get("/invite/:token", (c) => {
    const t = tr(c);
    const token = c.req.param("token");
    const u = c.get("store").inviteUser(token, "pair");
    return c.html(
      <Page {...base(c)} title={t("pair.title")} nav={null} bare>
        <Hero title={t("pair.title")}>
          {u ? (
            <>
              <p class="lead">{t("pair.text", { name: u.name })}</p>
              <form method="post" action={`/invite/${token}`} hx-boost="false">
                <button class="btn filled wide" type="submit">
                  {t("pair.button")}
                </button>
              </form>
              <p class="muted small">{t("pair.android")}</p>
            </>
          ) : (
            <Notice kind="error">{t("pair.invalid")}</Notice>
          )}
        </Hero>
      </Page>,
    );
  });

  app.post("/invite/:token", (c) => {
    if (rateLimited("pair:" + clientIp(c), 20)) return c.text("too many tries, wait a bit", 429);
    const r = c.get("store").redeemInvite(c.req.param("token"), deviceName(c.req.header("user-agent")));
    if (!r) return c.redirect(`/invite/${c.req.param("token")}`, 303);
    signIn(c, r.token);
    return c.redirect("/?welcome=1", 303);
  });

  app.get("/reset/:token", (c) => {
    const t = tr(c);
    const token = c.req.param("token");
    const u = c.get("store").inviteUser(token, "reset");
    return c.html(
      <Page {...base(c)} title={t("reset.title")} nav={null} bare>
        <Hero title={t("reset.title")}>
          <Flash c={c} />
          {u ? (
            <>
              <p class="lead">{t("reset.text", { name: u.name })}</p>
              <form method="post" action={`/reset/${token}`} class="stack" hx-boost="false">
                <input type="hidden" name="username" value={u.email ?? u.name} autocomplete="username" />
                <label class="field">
                  <span>{t("me.password.new")}</span>
                  <input type="password" name="password" minlength={8} autocomplete="new-password" required autofocus />
                </label>
                <button class="btn filled wide" type="submit">
                  {t("reset.button")}
                </button>
              </form>
            </>
          ) : (
            <Notice kind="error">{t("reset.invalid")}</Notice>
          )}
        </Hero>
      </Page>,
    );
  });

  app.post("/reset/:token", async (c) => {
    const token = c.req.param("token");
    if (rateLimited("reset:" + clientIp(c), 20)) return c.text("too many tries, wait a bit", 429);
    const f = await c.req.formData();
    try {
      const r = await c.get("store").redeemReset(token, String(f.get("password") ?? ""), deviceName(c.req.header("user-agent")));
      if (!r) return c.redirect(`/reset/${token}`, 303);
      signIn(c, r.token);
      return back(c, "/me", { ok: tr(c)("me.password.changed") });
    } catch {
      return back(c, `/reset/${token}`, { err: tr(c)("me.password.short") });
    }
  });

  // Everything below needs a signed-in user.
  app.use("*", async (c, next) => {
    if (!c.get("user")) return c.redirect("/login", 303);
    await next();
  });

  // ---- home -----------------------------------------------------------------------------------------
  app.get("/", (c) => {
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const u = c.get("user");
    const all = store.ledgersOf(u.id).map((l) => ledgerSummary(store, l, u.id));
    all.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    const active = all.filter((l) => !l.archived);
    const archived = all.filter((l) => l.archived);
    const ppl = people(store, u.id);
    const Row = ({ l }: { l: (typeof all)[number] }) => (
      <a class="list-item" href={`/l/${l.id}`}>
        <Avatar name={l.name} square={l.kind === "group"} />
        <span class="li-main">
          <span class="li-title">{l.name}</span>
          <span class="li-sub">
            {l.kind === "group" ? membersText(t, l.members) : t("home.direct")}
          </span>
        </span>
        <BalanceEnd amount={l.balance} currency={l.currency} locale={locale} t={t} />
      </a>
    );
    return c.html(
      <Page {...base(c)} title={t("home.title")} nav="home" fab={{ href: "/new", label: t("nav.newledger") }}>
        {c.req.query("welcome") && <Notice kind="ok">{t("pair.done")}</Notice>}
        <Flash c={c} />
        {all.length === 0 && <Empty icon={icons.people} title={t("home.empty.title")} text={t("home.empty")} />}
        {active.length > 0 && <div class="list">{active.map((l) => <Row l={l} />)}</div>}
        {all.length > 0 && (
          <section class="group">
            <h2 class="section">{t("home.people")}</h2>
            {ppl.length === 0 ? (
              <p class="quiet">{t("home.people.empty")}</p>
            ) : (
              <div class="list">
                {ppl.map((p) => (
                  <div class="list-item">
                    <Avatar name={p.name} />
                    <span class="li-main">
                      <span class="li-title">{p.name}</span>
                    </span>
                    <span class="li-stack">
                      {p.totals.map((x) => (
                        <BalanceEnd amount={x.amount} currency={x.currency} locale={locale} t={t} />
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        {archived.length > 0 && (
          <details class="archived group">
            <summary class="section">
              {t("home.archived")} ({archived.length})
              <Icon d={icons.chevron} size={20} />
            </summary>
            <div class="list">{archived.map((l) => <Row l={l} />)}</div>
          </details>
        )}
      </Page>,
    );
  });

  // ---- new ledger -----------------------------------------------------------------------------------
  app.get("/new", (c) => {
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    const others = store.pickable(u.id);
    const kind = c.req.query("kind") === "direct" ? "direct" : "group";
    return c.html(
      <Page {...base(c)} title={t("new.title")} nav={null} back="/" close>
        <Flash c={c} />
        <nav class="segmented" aria-label={t("new.title")}>
          <a class={kind === "group" ? "seg active" : "seg"} href="/new?kind=group" aria-current={kind === "group" ? "page" : undefined}>
            <Icon d={icons.check} size={18} />
            {t("new.group")}
          </a>
          <a class={kind === "direct" ? "seg active" : "seg"} href="/new?kind=direct" aria-current={kind === "direct" ? "page" : undefined}>
            <Icon d={icons.check} size={18} />
            {t("new.direct")}
          </a>
        </nav>
        <p class="quiet">{kind === "group" ? t("new.group.help") : t("new.direct.help")}</p>
        <form method="post" action="/new" class="stack">
          <input type="hidden" name="kind" value={kind} />
          <div class="card stack">
            {kind === "group" && (
              <label class="field">
                <span>{t("new.name")}</span>
                <input name="name" required maxlength={100} placeholder={t("new.name.placeholder")} autofocus />
              </label>
            )}
            <label class="field">
              <span>{t("new.currency")}</span>
              <select name="currency">
                {CURRENCIES.map((x) => (
                  <option value={x} selected={x === "EUR"}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {kind === "group" ? (
            <>
              <h2 class="section">{t("new.people")}</h2>
              <div class="list">
                <label class="list-item check-item">
                  <Avatar name={u.name} />
                  <span class="li-main">
                    <span class="li-title">{u.name}</span>
                    <span class="li-sub">{t("you.cap")}</span>
                  </span>
                  <input type="checkbox" checked disabled />
                </label>
                {others.length === 0 && (
                  <div class="list-item">
                    <NobodyToPick t={t} />
                  </div>
                )}
                {others.map((o) => (
                  <label class="list-item check-item">
                    <Avatar name={o.name} />
                    <span class="li-main">
                      <span class="li-title">{o.name}</span>
                    </span>
                    <input type="checkbox" name="users" value={o.id} />
                  </label>
                ))}
              </div>
              <div class="card stack">
                <label class="field">
                  <span>{t("new.guests")}</span>
                  <textarea name="guests" rows={3}></textarea>
                </label>
                <small class="help">{t("new.guests.help")}</small>
              </div>
            </>
          ) : (
            <div class="card stack">
              {others.length === 0 && <NobodyToPick t={t} />}
              <label class="field" hidden={others.length === 0}>
                <span>{t("new.with")}</span>
                <select name="with">
                  <option value="">{t("new.with.pick")}</option>
                  {others.map((o) => (
                    <option value={o.id}>{o.name}</option>
                  ))}
                </select>
              </label>
              <label class="field">
                <span>{t("new.with.guest")}</span>
                <input name="guest" maxlength={60} />
              </label>
            </div>
          )}
          <div class="form-bar">
            <button class="btn filled wide" type="submit">
              {t("create")}
            </button>
          </div>
        </form>
      </Page>,
    );
  });

  app.post("/new", async (c) => {
    const store = c.get("store");
    const u = c.get("user");
    const f = await c.req.formData();
    const kind = f.get("kind") === "direct" ? "direct" : "group";
    const currency = String(f.get("currency") ?? "EUR");
    if (!isCurrency(currency)) return back(c, "/new", { err: "currency" });
    const members: { id: string; name: string; user: string | null }[] = [{ id: newId(), name: u.name, user: u.id }];
    if (kind === "group") {
      for (const id of f.getAll("users")) {
        const o = store.user(String(id));
        if (o && !o.disabled && o.id !== u.id) members.push({ id: newId(), name: o.name, user: o.id });
      }
      for (const g of String(f.get("guests") ?? "").split(/\r?\n/)) {
        const name = g.trim();
        if (name) members.push({ id: newId(), name: name.slice(0, 60), user: null });
      }
    } else {
      const w = String(f.get("with") ?? "");
      const o = w ? store.user(w) : null;
      if (o && !o.disabled && o.id !== u.id) members.push({ id: newId(), name: o.name, user: o.id });
      else {
        const g = String(f.get("guest") ?? "").trim();
        if (!g) return back(c, "/new?kind=direct", { err: tr(c)("new.with.need") });
        members.push({ id: newId(), name: g.slice(0, 60), user: null });
      }
    }
    const id = newId();
    try {
      store.append(id, { id: newId(), type: "ledger.created", data: { kind, name: String(f.get("name") ?? ""), currency, members } }, u.id);
    } catch (e) {
      return back(c, `/new?kind=${kind}`, { err: errMsg(e) });
    }
    return c.redirect(`/l/${id}`, 303);
  });

  // ---- profile --------------------------------------------------------------------------------------
  app.get("/me", async (c) => {
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const u = c.get("user");
    const device = c.get("device");
    const devices = store.devices(u.id);
    const link = c.req.query("link");
    const colour = store.colour(u.id);
    const accent = colour.mode === "seed" ? colour.accent : null;
    const system = colour.mode === "system" ? colour : null;
    // With system colours on, no swatch here is the current one.
    const preset = system ? null : ACCENTS.find((a) => a.hex === (accent ?? ACCENTS[0].hex));
    const sourceName = system?.device ? (store.deviceName(system.device) ?? "?") : "?";
    return c.html(
      <Page
        {...base(c)}
        title={t("me.title")}
        nav="me"
        actions={
          <form method="post" action="/logout" hx-boost="false">
            <button class="btn text" type="submit" title={t("me.logout")}>
              <Icon d={icons.logout} size={18} />
              {t("me.logout.short")}
            </button>
          </form>
        }
      >
        <Flash c={c} />
        <section class="profile-head">
          <Avatar name={u.name} size="l" />
          <div class="profile-text">
            <h2 class="profile-name">{u.name}</h2>
            {u.email && <span class="li-sub">{u.email}</span>}
          </div>
          {u.admin && <span class="chip small">{t("admin.admin")}</span>}
        </section>

        <section class="group">
          <h2 class="section">{t("me.profile")}</h2>
          <form method="post" action="/me" class="card stack">
            <label class="field">
              <span>{t("me.name")}</span>
              <input name="name" value={u.name} required maxlength={60} autocomplete="name" />
            </label>
            <div class="stack-tight">
              <label class="field">
                <span>{t("me.iban")}</span>
                <input name="iban" value={u.iban ? prettyIban(u.iban) : ""} autocomplete="off" spellcheck={false} placeholder="NL00 BANK 0123 4567 89" />
              </label>
              <small class="help">{t("me.iban.help")}</small>
            </div>
            <label class="field">
              <span>{t("me.language")}</span>
              <select name="locale">
                <option value="" selected={!u.locale}>
                  {t("me.language.auto")}
                </option>
                <option value="en" selected={u.locale === "en"}>
                  English
                </option>
                <option value="nl" selected={u.locale === "nl"}>
                  Nederlands
                </option>
              </select>
            </label>
            <div class="actions-end">
              <button class="btn filled" type="submit">
                {t("save")}
              </button>
            </div>
          </form>
        </section>

        <section class="group" id="colour">
          <h2 class="section">{t("me.colour")}</h2>
          <form method="post" action="/me/accent" class="card stack accent-form" hx-boost="false">
            <p class="help">{t("me.colour.help")}</p>
            {system ? (
              <div class="system-colours" id="system-colours">
                <span class="system-dot" aria-hidden="true">
                  <Icon d={icons.device} size={20} />
                </span>
                <span class="li-main">
                  <span class="li-title">{t("me.colour.system")}</span>
                  <span class="li-sub wrap">{t("me.colour.system.from", { device: sourceName })}</span>
                </span>
              </div>
            ) : (
              <p class="help">{t("me.colour.system.phone")}</p>
            )}
            <div class="swatches" role="radiogroup" aria-label={t("me.colour")}>
              {ACCENTS.map((a, i) => (
                <label class={`swatch sw-${a.hex}`} title={t(a.label)}>
                  <input type="radio" name="accent" value={i === 0 ? "" : a.hex} checked={preset?.hex === a.hex} aria-label={t(a.label)} />
                  <Icon d={icons.check} size={20} />
                </label>
              ))}
              <label class="swatch custom" title={t("me.colour.custom")}>
                <input type="radio" name="accent" value="custom" checked={!system && !preset} aria-label={t("me.colour.custom")} />
                <input type="color" name="custom" value={"#" + (accent ?? ACCENTS[0].hex)} aria-label={t("me.colour.custom")} />
                <input type="hidden" name="custom_was" value={"#" + (accent ?? ACCENTS[0].hex)} />
              </label>
            </div>
            <div class="actions-end">
              <button class="btn filled" type="submit">
                {t("me.colour.save")}
              </button>
              {(accent || system) && (
                <button class="btn text" type="submit" name="reset" value="1">
                  {t("me.colour.reset")}
                </button>
              )}
            </div>
          </form>
        </section>

        <section class="group">
          <h2 class="section">{t("me.signin")}</h2>
          {u.email ? (
            <form method="post" action="/me/password" class="card stack" hx-boost="false">
              <p class="help">{t("me.signin.email", { email: u.email })}</p>
              <input type="hidden" name="username" value={u.email} autocomplete="username" />
              {u.has_password && (
                <label class="field">
                  <span>{t("me.password.current")}</span>
                  <input type="password" name="current" autocomplete="current-password" required />
                </label>
              )}
              <label class="field">
                <span>{t("me.password.new")}</span>
                <input type="password" name="new" minlength={8} autocomplete="new-password" required />
              </label>
              <div class="actions-end">
                <button class="btn tonal" type="submit">
                  {u.has_password ? t("me.password.change") : t("me.password.set")}
                </button>
              </div>
            </form>
          ) : (
            <div class="card info-row">
              <Icon d={icons.key} />
              <p>{t("me.signin.noemail")}</p>
            </div>
          )}
        </section>

        <section class="group">
          <h2 class="section">{t("me.push")}</h2>
          <div
            class="list"
            id="push-card"
            data-on={t("me.push.turnon")}
            data-off={t("me.push.turnoff")}
            data-help={t("me.push.help")}
            data-unsupported={t("me.push.unsupported")}
            data-blocked={t("me.push.blocked")}
            data-enabled={t("me.push.enabled")}
          >
            <div class="list-item">
              <span class="lead-icon">
                <Icon d={icons.bell} />
              </span>
              <span class="li-main">
                <span class="li-title">{t("me.push.item")}</span>
                <span class="li-sub wrap" id="push-status">
                  {t("me.push.help")}
                </span>
              </span>
              <button class="btn tonal small" type="button" id="push-toggle" hidden>
                {t("me.push.turnon")}
              </button>
            </div>
          </div>
        </section>

        <section class="group">
          <h2 class="section">{t("me.devices")}</h2>
          <div class="list">
            {devices.map((d) => (
              <div class="list-item">
                <span class="lead-icon">
                  <Icon d={icons.device} />
                </span>
                <span class="li-main">
                  <span class="li-title">{d.name}</span>
                  <span class="li-sub">
                    {d.id === device.id ? t("me.device.this") : t("me.device.seen", { time: relTime(d.last_seen_at ?? d.created_at, locale) })}
                  </span>
                </span>
                {d.id !== device.id && (
                  <form method="post" action={`/me/devices/${d.id}/revoke`}>
                    <button class="btn text small" type="submit">
                      {t("me.device.revoke")}
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </section>

        <section class="group" id="pair">
          <h2 class="section">{t("me.pair")}</h2>
          <div class="card stack">
            <p class="help">{t("me.pair.help")}</p>
            {link ? (
              <LinkBox url={link} t={t} qr={await qrSvg(link)} />
            ) : (
              <form method="post" action="/me/invite" class="actions-end">
                <button class="btn tonal" type="submit">
                  <Icon d={icons.link} size={18} />
                  {t("me.pair.make")}
                </button>
              </form>
            )}
          </div>
        </section>
      </Page>,
    );
  });

  app.post("/me/accent", async (c) => {
    const t = tr(c);
    const f = await c.req.formData();
    let accent: string | null = null;
    if (!f.get("reset")) {
      const custom = String(f.get("custom") ?? "");
      // Without script, changing the colour picker doesn't select its radio button, so a changed
      // picker counts as choosing it.
      const pick = custom && custom !== String(f.get("custom_was") ?? custom) ? "custom" : String(f.get("accent") ?? "");
      // With system colours on no swatch starts checked; saving without a pick keeps them.
      if (f.get("accent") === null && pick !== "custom") return back(c, "/me#colour");
      if (pick) {
        accent = normAccent(pick === "custom" ? custom : pick);
        if (!accent) return back(c, "/me#colour", { err: t("me.colour.invalid") });
      }
    }
    // The default seed is the default theme; no accent sheet needed for it. Either replaces system colours.
    if (accent === ACCENTS[0].hex) accent = null;
    c.get("store").setSeed(c.get("user").id, accent);
    return back(c, "/me#colour", { ok: t("me.colour.saved") });
  });

  app.post("/me", async (c) => {
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    const f = await c.req.formData();
    const name = String(f.get("name") ?? "").trim();
    const ibanRaw = String(f.get("iban") ?? "").trim();
    const locale = String(f.get("locale") ?? "");
    if (name.length < 1 || name.length > 60) return back(c, "/me", { err: t("me.name.invalid") });
    let iban: string | null = null;
    if (ibanRaw) {
      iban = normIban(ibanRaw);
      if (!iban) return back(c, "/me", { err: t("me.iban.invalid") });
    }
    const loc = locale === "en" || locale === "nl" ? locale : null;
    store.updateUser(u.id, { name });
    store.db.query("UPDATE users SET iban = ?, locale = ? WHERE id = ?").run(iban, loc, u.id);
    return back(c, "/me", { ok: translator(loc ?? c.get("locale"))("me.saved") });
  });

  app.post("/me/password", async (c) => {
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    if (!u.email) return back(c, "/me", { err: t("me.signin.noemail") });
    if (rateLimited("password:" + u.id, 10)) return back(c, "/me", { err: t("login.slow") });
    const f = await c.req.formData();
    if (u.has_password && !(await store.checkPassword(u.id, String(f.get("current") ?? ""))))
      return back(c, "/me", { err: t("me.password.wrong") });
    try {
      await store.setPassword(u.id, String(f.get("new") ?? ""));
    } catch {
      return back(c, "/me", { err: t("me.password.short") });
    }
    return back(c, "/me", { ok: t("me.password.changed") });
  });

  app.post("/me/invite", (c) => {
    if (rateLimited("selfinvite:" + c.get("user").id, 10)) return back(c, "/me", { err: tr(c)("login.slow") });
    const token = c.get("store").createInvite(c.get("user").id, "pair");
    return c.redirect(`/me?link=${encodeURIComponent(pairingUrl(c.get("config").publicUrl, token))}#pair`, 303);
  });

  app.post("/me/devices/:id/revoke", (c) => {
    c.get("store").revokeDevice(c.req.param("id"), c.get("user").id);
    return back(c, "/me");
  });

  // ---- admin ----------------------------------------------------------------------------------------
  const admin = new Hono<Env>();
  admin.use("*", async (c, next) => {
    if (!c.get("user").admin) return c.text(tr(c)("error.forbidden"), 403);
    await next();
  });

  admin.get("/", async (c) => {
    const t = tr(c);
    const store = c.get("store");
    const me = c.get("user");
    const link = c.req.query("link");
    const linkFor = c.req.query("for") ?? "";
    // The user or group row an action came from stays open.
    const open = c.req.query("open") ?? "";
    const reset = c.req.query("kind") === "reset";
    const devicesText = (n: number) => (n === 1 ? t("admin.devices.one") : t("admin.devices", { n }));
    const groups = store.groups();
    const users = store.users();
    return c.html(
      <Page {...base(c)} title={t("admin.title")} nav="admin">
        <Flash c={c} />
        {link && (
          <div class="card stack tonal-card" id="link">
            <h2 class="card-title">{t(reset ? "admin.reset.for" : "admin.link", { name: linkFor })}</h2>
            <p class="help">{t(reset ? "admin.reset.help" : "admin.link.help", { name: linkFor })}</p>
            <LinkBox url={link} t={t} qr={await qrSvg(link)} />
          </div>
        )}
        <div class="list">
          {users.map((x) => (
            <details class="list-item expand" id={`user-${x.id}`} open={open === x.id}>
              <summary>
                <Avatar name={x.name} />
                <span class="li-main">
                  <span class="li-title">
                    {x.name}
                    {x.admin && <span class="chip small">{t("admin.admin")}</span>}
                    {x.disabled && <span class="chip small warn">{t("admin.disabled")}</span>}
                  </span>
                  <span class="li-sub">
                    {x.email ? `${x.email}, ` : ""}
                    {devicesText(store.devices(x.id).length)}
                    {store.groupsOf(x.id).map((g) => `, ${g.name}`)}
                  </span>
                </span>
                <span class="expand-icon">
                  <Icon d={icons.chevron} size={20} />
                </span>
              </summary>
              <div class="expand-body stack">
                <form method="post" action={`/admin/users/${x.id}`} class="row">
                  <input type="hidden" name="action" value="name" />
                  <label class="field grow">
                    <span>{t("admin.name")}</span>
                    <input name="name" value={x.name} required maxlength={60} />
                  </label>
                  <button class="btn tonal" type="submit">
                    {t("save")}
                  </button>
                </form>
                <form method="post" action={`/admin/users/${x.id}`} class="row">
                  <input type="hidden" name="action" value="email" />
                  <label class="field grow">
                    <span>{t("login.email")}</span>
                    <input type="email" name="email" value={x.email ?? ""} />
                  </label>
                  <button class="btn tonal" type="submit">
                    {t("save")}
                  </button>
                </form>
                <UserGroups t={t} user={x} groups={groups} mine={store.groupsOf(x.id)} />
                {store.devices(x.id).length > 0 && (
                  <div class="stack-tight">
                    <span class="field-label">{t("admin.user.devices")}</span>
                    <div class="list inset">
                      {store.devices(x.id).map((d) => (
                        <div class="list-item">
                          <span class="lead-icon">
                            <Icon d={icons.device} />
                          </span>
                          <span class="li-main">
                            <span class="li-title">{d.name}</span>
                            <span class="li-sub">{t("me.device.seen", { time: relTime(d.last_seen_at ?? d.created_at, c.get("locale")) })}</span>
                          </span>
                          <form method="post" action={`/admin/devices/${d.id}/revoke`}>
                            <input type="hidden" name="user" value={x.id} />
                            <button class="btn text small" type="submit">
                              {t("me.device.revoke")}
                            </button>
                          </form>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div class="row wrap">
                  {!x.disabled && (
                    <form method="post" action={`/admin/users/${x.id}`}>
                      <input type="hidden" name="action" value="invite" />
                      <button class="btn tonal small" type="submit">
                        <Icon d={icons.link} size={18} />
                        {t("admin.invite")}
                      </button>
                    </form>
                  )}
                  {!x.disabled && x.email && (
                    <form method="post" action={`/admin/users/${x.id}`}>
                      <input type="hidden" name="action" value="reset" />
                      <button class="btn tonal small" type="submit">
                        <Icon d={icons.key} size={18} />
                        {t("admin.reset")}
                      </button>
                    </form>
                  )}
                  {x.id !== me.id && (
                    <>
                      <form method="post" action={`/admin/users/${x.id}`}>
                        <input type="hidden" name="action" value={x.admin ? "unadmin" : "admin"} />
                        <button class="btn outlined small" type="submit">
                          {x.admin ? t("admin.unadmin") : t("admin.makeadmin")}
                        </button>
                      </form>
                      <form method="post" action={`/admin/users/${x.id}`}>
                        <input type="hidden" name="action" value={x.disabled ? "enable" : "disable"} />
                        <button class={x.disabled ? "btn outlined small" : "btn outlined small danger"} type="submit">
                          {x.disabled ? t("admin.enable") : t("admin.disable")}
                        </button>
                      </form>
                    </>
                  )}
                </div>
              </div>
            </details>
          ))}
        </div>
        <section class="group" id="groups">
          <h2 class="section">{t("admin.groups")}</h2>
          <p class="quiet">{t("admin.groups.help")}</p>
          {groups.length === 0 ? (
            <p class="quiet">{t("admin.groups.none")}</p>
          ) : (
            <div class="list">
              {groups.map((g) => {
                const outside = users.filter((x) => !x.disabled && !g.users.some((m) => m.id === x.id));
                return (
                  <details class="list-item expand" id={`group-${g.id}`} open={open === g.id}>
                    <summary>
                      <Avatar name={g.name} square />
                      <span class="li-main">
                        <span class="li-title">{g.name}</span>
                        <span class="li-sub">{membersText(t, g.users.length)}</span>
                      </span>
                      <span class="expand-icon">
                        <Icon d={icons.chevron} size={20} />
                      </span>
                    </summary>
                    <div class="expand-body stack">
                      <div class="chips">
                        {g.users.length === 0 && <span class="help">{t("admin.group.empty")}</span>}
                        {g.users.map((m) => (
                          <form method="post" action={`/admin/groups/${g.id}`} class="chip-form">
                            <input type="hidden" name="action" value="remove" />
                            <input type="hidden" name="user" value={m.id} />
                            <button class="chip input" type="submit" title={t("admin.group.remove", { name: m.name, group: g.name })}>
                              <span>{m.name}</span>
                              <Icon d={icons.close} size={18} />
                            </button>
                          </form>
                        ))}
                      </div>
                      {outside.length > 0 && (
                        <form method="post" action={`/admin/groups/${g.id}`} class="row">
                          <input type="hidden" name="action" value="add" />
                          <select name="user" class="grow" aria-label={t("admin.group.add")}>
                            {outside.map((x) => (
                              <option value={x.id}>{x.name}</option>
                            ))}
                          </select>
                          <button class="btn tonal" type="submit">
                            <Icon d={icons.personAdd} size={18} />
                            {t("add")}
                          </button>
                        </form>
                      )}
                      <form method="post" action={`/admin/groups/${g.id}`} class="row">
                        <input type="hidden" name="action" value="rename" />
                        <label class="field grow">
                          <span>{t("admin.group.name")}</span>
                          <input name="name" value={g.name} required maxlength={60} />
                        </label>
                        <button class="btn tonal" type="submit">
                          {t("more.rename")}
                        </button>
                      </form>
                      <form method="post" action={`/admin/groups/${g.id}`} class="actions-end">
                        <input type="hidden" name="action" value="delete" />
                        <button class="btn outlined small danger" type="submit">
                          <Icon d={icons.delete} size={18} />
                          {t("admin.group.delete")}
                        </button>
                      </form>
                    </div>
                  </details>
                );
              })}
            </div>
          )}
          <form method="post" action="/admin/groups" class="card row">
            <label class="field grow">
              <span>{t("admin.group.new")}</span>
              <input name="name" required maxlength={60} placeholder={t("admin.group.placeholder")} />
            </label>
            <button class="btn filled" type="submit">
              <Icon d={icons.add} size={18} />
              {t("create")}
            </button>
          </form>
        </section>
        <section class="group">
          <h2 class="section">{t("admin.new")}</h2>
          <form method="post" action="/admin/users" class="card stack">
            <label class="field">
              <span>{t("admin.name")}</span>
              <input name="name" required maxlength={60} />
            </label>
            <label class="field">
              <span>{t("admin.email.optional")}</span>
              <input type="email" name="email" />
            </label>
            <label class="switch-row">
              <span class="grow">{t("admin.makeadmin")}</span>
              <input type="checkbox" name="admin" value="1" class="switch" />
            </label>
            <div class="actions-end">
              <button class="btn filled" type="submit">
                <Icon d={icons.personAdd} size={18} />
                {t("create")}
              </button>
            </div>
          </form>
        </section>
      </Page>,
    );
  });

  admin.post("/users", async (c) => {
    const store = c.get("store");
    const f = await c.req.formData();
    const name = String(f.get("name") ?? "").trim();
    if (name.length < 1 || name.length > 60) return back(c, "/admin", { err: tr(c)("me.name.invalid") });
    const email = String(f.get("email") ?? "").trim();
    if (email && store.userByEmail(email)) return back(c, "/admin", { err: tr(c)("admin.email.taken") });
    const u = store.createUser(name, f.get("admin") === "1");
    try {
      if (email) store.setEmail(u.id, email);
    } catch (e) {
      return back(c, "/admin", { err: errMsg(e) });
    }
    const url = pairingUrl(c.get("config").publicUrl, store.createInvite(u.id, "pair"));
    return c.redirect(`/admin?link=${encodeURIComponent(url)}&for=${encodeURIComponent(u.name)}#link`, 303);
  });

  admin.post("/users/:id", async (c) => {
    const store = c.get("store");
    const me = c.get("user");
    const u = store.user(c.req.param("id"));
    if (!u) return back(c, "/admin");
    const f = await c.req.formData();
    const action = String(f.get("action") ?? "");
    const self = u.id === me.id;
    const pub = c.get("config").publicUrl;
    const name = encodeURIComponent(u.name);
    try {
      switch (action) {
        case "name": {
          const n = String(f.get("name") ?? "").trim();
          if (n.length < 1 || n.length > 60) return back(c, "/admin", { err: tr(c)("me.name.invalid") });
          store.updateUser(u.id, { name: n });
          break;
        }
        case "email":
          store.setEmail(u.id, String(f.get("email") ?? "").trim() || null);
          break;
        case "invite":
          return c.redirect(`/admin?link=${encodeURIComponent(pairingUrl(pub, store.createInvite(u.id, "pair")))}&for=${name}#link`, 303);
        case "reset":
          return c.redirect(`/admin?kind=reset&link=${encodeURIComponent(resetUrl(pub, store.createInvite(u.id, "reset")))}&for=${name}#link`, 303);
        case "admin":
          store.updateUser(u.id, { admin: true });
          break;
        case "unadmin":
          if (!self) store.updateUser(u.id, { admin: false });
          break;
        case "disable":
          if (!self) store.updateUser(u.id, { disabled: true });
          break;
        case "enable":
          store.updateUser(u.id, { disabled: false });
          break;
      }
    } catch (e) {
      return back(c, userRow(u.id), { err: errMsg(e) });
    }
    return back(c, userRow(u.id));
  });

  admin.post("/devices/:id/revoke", async (c) => {
    c.get("store").revokeDevice(c.req.param("id"));
    const f = await c.req.formData();
    return back(c, userRow(String(f.get("user") ?? "")));
  });

  // ---- groups -----------------------------------------------------------------------------------------
  admin.post("/groups", async (c) => {
    const f = await c.req.formData();
    const name = String(f.get("name") ?? "").trim();
    if (name.length < 1 || name.length > 60) return back(c, "/admin#groups", { err: tr(c)("admin.group.invalid") });
    const g = c.get("store").createGroup(name);
    return back(c, groupRow(g.id));
  });

  // From a user's row: put them in one more group.
  admin.post("/groups/join", async (c) => {
    const store = c.get("store");
    const f = await c.req.formData();
    const g = store.group(String(f.get("group") ?? ""));
    const u = store.user(String(f.get("user") ?? ""));
    if (g && u) store.addToGroup(g.id, u.id);
    return back(c, userRow(u?.id ?? ""));
  });

  admin.post("/groups/:id", async (c) => {
    const store = c.get("store");
    const g = store.group(c.req.param("id"));
    if (!g) return back(c, "/admin#groups");
    const f = await c.req.formData();
    const to = f.get("back") === "users" ? userRow(String(f.get("user") ?? "")) : groupRow(g.id);
    switch (String(f.get("action") ?? "")) {
      case "rename": {
        const name = String(f.get("name") ?? "").trim();
        if (name.length < 1 || name.length > 60) return back(c, to, { err: tr(c)("admin.group.invalid") });
        store.renameGroup(g.id, name);
        break;
      }
      case "delete":
        store.deleteGroup(g.id);
        return back(c, "/admin#groups", { ok: tr(c)("admin.group.deleted", { name: g.name }) });
      case "add": {
        const u = store.user(String(f.get("user") ?? ""));
        if (u) store.addToGroup(g.id, u.id);
        break;
      }
      case "remove":
        store.removeFromGroup(g.id, String(f.get("user") ?? ""));
        break;
    }
    return back(c, to);
  });

  app.route("/admin", admin);
  app.route("/l", ledgerRoutes());
  return app;
}
