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
import { format, isCurrency } from "../money";
import { ledgerSummary, people, peopleTotals } from "../present";
import { type Group, newId } from "../store";
import { normAccent, pageTheme } from "../theme";
import { Avatar, BalanceEnd, Empty, HeroCard, HeroChip, Icon, icons, mediumDateTime, moneyTone, Notice, Page, relTime, SectionHeader } from "./layout";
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

/**
 * The welcome pages (the app's WelcomeScreen): its mark, the name in display type, a line of text
 * and the page's own form under it.
 */
function Hero({ title, text, children }: { title: string; text?: string; children?: any }) {
  return (
    <section class="welcome">
      <span class="welcome-art" aria-hidden="true">
        <span class="w-clover sh-clover4leaf"></span>
        <span class="w-sun sh-sunny"></span>
        <span class="w-dot"></span>
        <span class="w-cookie sh-cookie9sided">€</span>
      </span>
      <h1 class="welcome-title">{title}</h1>
      {text && <p class="welcome-text">{text}</p>}
      {children}
    </section>
  );
}

export function web() {
  const app = new Hono<Env>();

  // ---- signed out ---------------------------------------------------------------------------------
  app.get("/login", (c) => {
    if (c.get("user")) return c.redirect("/", 303);
    const t = tr(c);
    const email = c.req.query("mode") === "email";
    return c.html(
      <Page {...base(c)} title={t("login.title")} nav={null} bare>
        <Hero title={t("app")} text={t("welcome.text")}>
          <Flash c={c} />
          <input type="radio" name="mode" id="mode-link" class="mode-input" checked={!email} />
          <input type="radio" name="mode" id="mode-email" class="mode-input" checked={email} />
          <div class="segmented" role="radiogroup" aria-label={t("login.title")}>
            <label class="seg mode-link" for="mode-link">
              <span>{t("welcome.mode.link")}</span>
            </label>
            <label class="seg mode-email" for="mode-email">
              <span>{t("welcome.mode.email")}</span>
            </label>
          </div>
          <form method="get" action="/pair" class="welcome-mode by-link">
            <div class="welcome-card">
              <label class="field with-icon">
                <span>{t("welcome.link")}</span>
                <input name="link" inputmode="url" autocomplete="off" required placeholder={new URL(c.get("config").publicUrl).origin + "/invite/…"} />
                <Icon d={icons.link} />
              </label>
            </div>
            <button class="btn filled wide" type="submit">
              {t("welcome.pair")}
            </button>
            <p class="welcome-hint">{t("welcome.hint")}</p>
          </form>
          <form method="post" action="/login" class="welcome-mode by-email" hx-boost="false">
            <div class="welcome-card">
              <label class="field with-icon">
                <span>{t("login.name")}</span>
                <input name="login" autocomplete="username" autocapitalize="none" spellcheck={false} required />
                <Icon d={icons.email} />
              </label>
              <label class="field with-icon">
                <span>{t("login.password")}</span>
                <input type="password" name="password" autocomplete="current-password" required />
                <Icon d={icons.lock} />
              </label>
            </div>
            <button class="btn filled wide" type="submit">
              {t("login.button")}
            </button>
            <p class="welcome-hint">{t("login.help")}</p>
          </form>
        </Hero>
      </Page>,
    );
  });

  // A pairing link pasted on the sign-in page: on to its own page.
  app.get("/pair", (c) => {
    const token = (c.req.query("link") ?? "").trim().match(/\/invite\/([A-Za-z0-9_-]+)/)?.[1];
    if (!token) return back(c, "/login", { err: tr(c)("welcome.badlink") });
    return c.redirect(`/invite/${token}`, 303);
  });

  app.post("/login", async (c) => {
    const t = tr(c);
    const f = await c.req.formData();
    // An email or an alias; `email` is the field's name on pages from before aliases.
    const login = String(f.get("login") ?? f.get("email") ?? "").trim().toLowerCase();
    if (rateLimited("login:" + clientIp(c), 10) || rateLimited("login:" + login, 10)) return back(c, "/login?mode=email", { err: t("login.slow") });
    const r = await c.get("store").login(login, String(f.get("password") ?? ""), deviceName(c.req.header("user-agent")));
    if (!r) return back(c, "/login?mode=email", { err: t("login.wrong") });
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
        <Hero title={t("app")} text={u ? t("pair.text", { name: u.name }) : undefined}>
          {u ? (
            <>
              <form method="post" action={`/invite/${token}`} hx-boost="false">
                <button class="btn filled wide" type="submit">
                  {t("pair.button")}
                </button>
              </form>
              <p class="welcome-hint">{t("pair.android")}</p>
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
        <Hero title={t("app")} text={u ? t("reset.text", { name: u.name }) : undefined}>
          <Flash c={c} />
          {u ? (
            <>
              <form method="post" action={`/reset/${token}`} class="welcome-mode" hx-boost="false">
                <input type="hidden" name="username" value={u.email ?? u.name} autocomplete="username" />
                <div class="welcome-card">
                  <label class="field with-icon">
                    <span>{t("me.password.new")}</span>
                    <input type="password" name="password" minlength={8} autocomplete="new-password" required />
                    <Icon d={icons.lock} />
                  </label>
                </div>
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

  // Everything below needs a signed-in user, and one without a password finishes setup first.
  app.use("*", async (c, next) => {
    const u = c.get("user");
    if (!u) return c.redirect("/login", 303);
    if (!u.has_password && c.req.path !== "/setup") return c.redirect("/setup", 303);
    await next();
  });

  // ---- setup: a sign-in name and a password, as the app's setup screen asks -----------------------
  app.get("/setup", (c) => {
    const t = tr(c);
    const u = c.get("user");
    if (u.has_password) return c.redirect("/", 303);
    return c.html(
      // No signed-in page scripts here: live updates and push answer 403 until setup is done.
      <Page {...base(c)} user={null} title={t("setup.title")} nav={null} bare>
        <Hero title={t("setup.title")} text={t("setup.text", { name: u.name })}>
          <Flash c={c} />
          <form method="post" action="/setup" class="welcome-mode" hx-boost="false">
            <div class="welcome-card">
              {u.email ? (
                <label class="field with-icon">
                  <span>{t("login.email")}</span>
                  <input type="email" value={u.email} readonly autocomplete="username" />
                  <Icon d={icons.email} />
                </label>
              ) : (
                <label class="field with-icon">
                  <span>{t("setup.email")}</span>
                  <input type="email" name="email" autocomplete="email" />
                  <Icon d={icons.email} />
                </label>
              )}
              <label class="field with-icon">
                <span>{u.email ? t("alias") : t("setup.alias")}</span>
                <input name="alias" value={u.alias ?? ""} maxlength={32} autocomplete={u.email ? "off" : "username"} autocapitalize="none" spellcheck={false} />
                <Icon d={icons.person} />
                <small class="supporting">{t("alias.rule")}</small>
              </label>
              <label class="field with-icon">
                <span>{t("login.password")}</span>
                <input type="password" name="password" minlength={8} maxlength={200} autocomplete="new-password" required />
                <Icon d={icons.lock} />
                <small class="supporting">{t("me.password.rule")}</small>
              </label>
            </div>
            <button class="btn filled wide" type="submit">
              {t("setup.button")}
            </button>
          </form>
          <form method="post" action="/logout" hx-boost="false">
            <button class="btn text" type="submit">
              {t("setup.signout")}
            </button>
          </form>
        </Hero>
      </Page>,
    );
  });

  app.post("/setup", async (c) => {
    const t = tr(c);
    const u = c.get("user");
    if (u.has_password) return c.redirect("/", 303);
    if (rateLimited("password:" + u.id, 10)) return back(c, "/setup", { err: t("login.slow") });
    const f = await c.req.formData();
    const messages: Record<string, string> = {
      invalid_email: t("email.invalid"),
      email_taken: t("admin.email.taken"),
      invalid_alias: t("alias.invalid"),
      alias_taken: t("alias.taken"),
      name_required: t("setup.needname"),
      invalid_password: t("me.password.short"),
    };
    try {
      await c.get("store").finishSetup(u.id, {
        email: String(f.get("email") ?? ""),
        alias: String(f.get("alias") ?? ""),
        password: String(f.get("password") ?? ""),
      });
    } catch (e) {
      return back(c, "/setup", { err: (e instanceof DomainError && messages[e.code]) || errMsg(e) });
    }
    return c.redirect("/?welcome=1", 303);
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
        <Avatar name={l.name} id={l.kind === "group" ? l.id : l.name} letters={l.kind === "group" ? 2 : 1} size={48} />
        <span class="li-main">
          <span class="li-title">{l.name}</span>
          <span class="li-sub">{l.kind === "group" ? membersText(t, l.members) : t("ledger.direct")}</span>
        </span>
        <BalanceEnd amount={l.balance} currency={l.currency} locale={locale} t={t} />
      </a>
    );
    // Your net over everyone, per currency, biggest first, as the app gets it from /api/people/totals.
    const sorted = peopleTotals(store, u.id).map((x) => [x.currency, x.amount] as const);
    const main = sorted[0];
    const owedBy = ppl.filter((p) => p.totals.some((x) => x.amount > 0)).length;
    const owedTo = ppl.filter((p) => p.totals.some((x) => x.amount < 0)).length;
    const plural = (key: string, n: number) => t(n === 1 ? `${key}.one` : key, { n });
    const actions = (
      <>
        {u.admin && (
          <a class="icon-btn" href="/admin" aria-label={t("admin.title")} title={t("admin.title")}>
            <Icon d={icons.adminPanelSettings} />
          </a>
        )}
        <a class="icon-btn profile-btn" href="/me" aria-label={t("me.profile")} title={t("me.profile")}>
          <Avatar name={u.name} size={36} />
        </a>
      </>
    );
    return c.html(
      <Page {...base(c)} title={t("app")} subtitle={u.name} nav="home" actions={actions} fab={{ href: "/new", label: t("nav.newledger") }}>
        {c.req.query("welcome") && <Notice kind="ok">{t("pair.done")}</Notice>}
        <Flash c={c} />
        <HeroCard tone="primary" class="home-hero">
          {main ? (
            <>
              <span class="hero-label">{t(main[1] > 0 ? "hero.get" : "hero.owe")}</span>
              <span class="hero-amount">{format(Math.abs(main[1]), main[0], locale)}</span>
              {sorted.slice(1).map(([cur, a]) => (
                <span class="hero-more">{(a > 0 ? "+" : "-") + format(Math.abs(a), cur, locale)}</span>
              ))}
            </>
          ) : (
            <span class="hero-headline large">{t("home.allsettled")}</span>
          )}
          {owedBy + owedTo > 0 && (
            <span class="hero-chips">
              {owedBy > 0 && <HeroChip icon={icons.southWest}>{plural("hero.oweyou", owedBy)}</HeroChip>}
              {owedTo > 0 && <HeroChip icon={icons.northEast}>{plural("hero.youowe", owedTo)}</HeroChip>}
            </span>
          )}
        </HeroCard>
        {ppl.length > 0 && (
          <>
            <SectionHeader>{t("home.people")}</SectionHeader>
            <div class="people-row">
              {ppl.map((p) => {
                const first = p.totals[0]?.amount ?? 0;
                const oneSign = p.totals.every((x) => x.amount > 0 === first > 0);
                const spoken = p.totals
                  .map((x) => t(x.amount > 0 ? "person.owesyou.long" : "person.youowe.long", { name: p.name, amount: format(Math.abs(x.amount), x.currency, locale) }))
                  .join(". ");
                return (
                  <div class="person-card" role="group" aria-label={spoken}>
                    <Avatar name={p.name} size={56} />
                    <span class="person-name">{p.name}</span>
                    {p.totals.map((x) => (
                      <span class={`person-amount ${moneyTone(x.amount)}`}>{format(Math.abs(x.amount), x.currency, locale)}</span>
                    ))}
                    {oneSign && first !== 0 && <span class="person-caption">{t(first > 0 ? "person.owesyou" : "person.youowe")}</span>}
                  </div>
                );
              })}
            </div>
          </>
        )}
        <SectionHeader>{t("home.ledgers")}</SectionHeader>
        {active.length === 0 && <Empty icon={icons.groups} title={t("home.empty.title")} text={t("home.empty")} />}
        {active.length > 0 && <div class="list">{active.map((l) => <Row l={l} />)}</div>}
        {archived.length > 0 && (
          <details class="list archived">
            <summary class="list-item">
              <Icon d={icons.inventory2} />
              <span class="li-main">
                <span class="li-title">
                  {t("home.archived")} ({archived.length})
                </span>
              </span>
              <span class="expand-icon">
                <Icon d={icons.expandMore} />
              </span>
            </summary>
            {archived.map((l) => (
              <Row l={l} />
            ))}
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
      <Page {...base(c)} title={t("new.title")} nav={null} back="/">
        <Flash c={c} />
        <form method="post" action="/new" class="new-form">
          <input type="hidden" name="kind" value={kind} />
          <nav class="segmented" aria-label={t("new.title")}>
            <a class={kind === "group" ? "seg active" : "seg"} href="/new?kind=group" aria-current={kind === "group" ? "page" : undefined}>
              <span>{t("new.group")}</span>
            </a>
            <a class={kind === "direct" ? "seg active" : "seg"} href="/new?kind=direct" aria-current={kind === "direct" ? "page" : undefined}>
              <span>{t("new.direct")}</span>
            </a>
          </nav>
          <p class="t-body-m muted">{kind === "group" ? t("new.group.help") : t("new.direct.help")}</p>
          {kind === "group" && (
            <label class="field new-name">
              <span>{t("new.name")}</span>
              <input name="name" required maxlength={100} />
            </label>
          )}
          <label class="field new-currency">
            <span>{t("new.currency")}</span>
            <select name="currency">
              {CURRENCIES.map((x) => (
                <option value={x} selected={x === "EUR"}>
                  {x}
                </option>
              ))}
            </select>
          </label>
          {kind === "group" ? (
            <>
              <span class="field-label">{t("new.members")}</span>
              <p class="t-body-m">{t("new.youarein", { name: u.name })}</p>
              {others.length === 0 && <NobodyToPick t={t} />}
              {others.map((o) => (
                <label class="check-row">
                  <input type="checkbox" name="users" value={o.id} />
                  <span>{o.name}</span>
                </label>
              ))}
              <span class="field-label">{t("new.guests")}</span>
              <p class="t-body-s muted">{t("new.guests.help")}</p>
              <div class="guest-row">
                <label class="field grow">
                  <span>{t("new.name")}</span>
                  <textarea name="guests" rows={1}></textarea>
                </label>
                <span class="icon-btn" aria-hidden="true">
                  <Icon d={icons.add} />
                </span>
              </div>
            </>
          ) : (
            <>
              <span class="field-label">{t("new.with")}</span>
              {others.length === 0 && <NobodyToPick t={t} />}
              {others.map((o) => (
                <label class="check-row">
                  <input type="radio" name="with" value={o.id} />
                  <span>{o.name}</span>
                </label>
              ))}
              <label class="field">
                <span>{t("new.with.guest")}</span>
                <input name="guest" maxlength={60} />
              </label>
            </>
          )}
          <button class="btn filled create-btn" type="submit">
            {t("create")}
          </button>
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
    const publicUrl = c.get("config").publicUrl;
    const languages = [
      { value: "", label: t("me.language.browser") },
      { value: "en", label: "English" },
      { value: "nl", label: "Nederlands" },
    ];
    return c.html(
      <Page {...base(c)} title={t("me.profile")} nav="me" back="/">
        <Flash c={c} />
        <form method="post" action="/me" class="profile-form">
          <h2 class="section-title">{t("me.you")}</h2>
          <div class="pad stack-tight">
            <label class="field">
              <span>{t("me.yourname")}</span>
              <input name="name" value={u.name} required maxlength={60} autocomplete="name" />
            </label>
            <label class="field">
              <span>{t("me.iban")}</span>
              <input name="iban" value={u.iban ? prettyIban(u.iban) : ""} autocomplete="off" spellcheck={false} />
              <small class="supporting">{t("me.iban.hint")}</small>
            </label>
            <label class="field">
              <span>{t("alias")}</span>
              <input name="alias" value={u.alias ?? ""} maxlength={32} autocomplete="off" autocapitalize="none" spellcheck={false} />
              <small class="supporting">{t("alias.rule")}</small>
            </label>
            {u.email && <p class="t-body-m">{t("me.email", { email: u.email })}</p>}
            <div>
              <button class="btn filled" type="submit">
                {t("save")}
              </button>
            </div>
          </div>
          <h2 class="section-title">{t("me.language")}</h2>
          <div class="segmented pad-x" role="radiogroup" aria-label={t("me.language")}>
            {languages.map((l) => (
              <button class={(u.locale ?? "") === l.value ? "seg active" : "seg"} type="submit" name="locale" value={l.value} aria-pressed={(u.locale ?? "") === l.value ? "true" : "false"}>
                <span>{l.label}</span>
              </button>
            ))}
          </div>
          {/* After the language buttons, so a pressed one comes first in the form data. */}
          <input type="hidden" name="locale" value={u.locale ?? ""} />
        </form>

        <form method="post" action="/me/accent" class="accent-form" id="colour" hx-boost="false">
          <h2 class="section-title">{t("me.colour")}</h2>
          <div class="pad">
            <p class="t-body-s muted">{t("me.colour.help")}</p>
            <div class="swatches" role="radiogroup" aria-label={t("me.colour")}>
              <span class={system ? "swatch system chosen" : "swatch system"} title={t("me.colour.system.phone")} aria-label={t("colour.system")}>
                <Icon d={system ? icons.check : icons.wallpaper} />
              </span>
              {ACCENTS.map((a, i) => (
                <label class={`swatch sw-${a.hex}`} title={t(a.label)}>
                  <input type="radio" name="accent" value={i === 0 ? "" : a.hex} checked={preset?.hex === a.hex} aria-label={t(a.label)} />
                  <Icon d={icons.check} />
                </label>
              ))}
              <label class={!system && !preset ? "swatch custom chosen" : "swatch custom"} title={t("me.colour.custom")}>
                <input type="radio" name="accent" value="custom" checked={!system && !preset} aria-label={t("me.colour.custom")} />
                <input type="color" name="custom" value={"#" + (accent ?? ACCENTS[0].hex)} aria-label={t("me.colour.custom")} />
                <input type="hidden" name="custom_was" value={"#" + (accent ?? ACCENTS[0].hex)} />
                <Icon d={!system && !preset ? icons.check : icons.palette} />
              </label>
            </div>
            {system && (
              <p class="t-body-s muted" id="system-colours">
                {t("me.colour.system")}. {t("me.colour.system.from", { device: sourceName })}
              </p>
            )}
            <div class="accent-actions">
              <button class="btn filled accent-save" type="submit">
                {t("me.colour.save")}
              </button>
              {(accent || system) && (
                <button class="btn text" type="submit" name="reset" value="1">
                  {t("me.colour.reset")}
                </button>
              )}
            </div>
          </div>
        </form>

        <h2 class="section-title">{t("me.push")}</h2>
        <div
          class="plain-item three-line push-row"
          id="push-card"
          data-on={t("me.push.turnon")}
          data-off={t("me.push.turnoff")}
          data-help={t("me.push.help")}
          data-unsupported={t("me.push.unsupported")}
          data-blocked={t("me.push.blocked")}
          data-enabled={t("me.push.enabled")}
        >
          <span class="lead">
            <Icon d={icons.notifications} />
          </span>
          <span class="li-main">
            <span class="li-title">{t("me.push.item")}</span>
            <span class="li-sub wrap" id="push-status">
              {t("me.push.help")}
            </span>
          </span>
          <button class="btn tonal" type="button" id="push-toggle" hidden>
            {t("me.push.turnon")}
          </button>
        </div>

        <h2 class="section-title">{t("me.password.title")}</h2>
        {u.email || u.alias ? (
          <form method="post" action="/me/password" class="pad stack-tight" hx-boost="false">
            <p class="t-body-s muted">{t(u.has_password ? "me.password.changeexplain" : "me.password.setexplain")}</p>
            <input type="hidden" name="username" value={u.email ?? u.alias ?? ""} autocomplete="username" />
            {u.has_password && (
              <label class="field">
                <span>{t("me.password.current")}</span>
                <input type="password" name="current" autocomplete="current-password" required />
              </label>
            )}
            <label class="field">
              <span>{t("me.password.newshort")}</span>
              <input type="password" name="new" minlength={8} autocomplete="new-password" required />
              <small class="supporting">{t("me.password.rule")}</small>
            </label>
            <div>
              <button class="btn outlined" type="submit">
                {u.has_password ? t("me.password.change") : t("me.password.set")}
              </button>
            </div>
          </form>
        ) : (
          <p class="pad t-body-m muted">{t("me.signin.noemail")}</p>
        )}

        <h2 class="section-title">{t("me.devices")}</h2>
        <div class="plain-list">
          {devices.map((d) => (
            <div class="plain-item two-line">
              <span class="li-main">
                <span class="li-title">{d.id === device.id ? t("me.device.thisname", { name: d.name }) : d.name}</span>
                <span class="li-sub">{t("me.device.lastused", { time: mediumDateTime(d.last_seen_at ?? d.created_at, locale) })}</span>
              </span>
              {d.id === device.id ? (
                <form method="post" action="/logout" hx-boost="false">
                  <button class="btn text" type="submit" title={t("me.logout")}>
                    {t("me.logout.short")}
                  </button>
                </form>
              ) : (
                <form method="post" action={`/me/devices/${d.id}/revoke`}>
                  <button class="btn text" type="submit">
                    {t("me.device.revokeshort")}
                  </button>
                </form>
              )}
            </div>
          ))}
        </div>
        <div class="tab-action" id="pair">
          {link ? (
            <div class="card stack pair-card">
              <p class="help">{t("me.pair.help")}</p>
              <LinkBox url={link} t={t} qr={await qrSvg(link)} />
            </div>
          ) : (
            <form method="post" action="/me/invite">
              <button class="btn tonal" type="submit">
                {t("me.pair.button")}
              </button>
            </form>
          )}
        </div>
        <h2 class="section-title">{t("me.server")}</h2>
        <p class="pad t-body-m server-url">{publicUrl}</p>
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
    if (f.has("alias")) {
      const alias = String(f.get("alias")).trim();
      if (!alias && !u.email && u.alias) return back(c, "/me", { err: t("alias.required") });
      try {
        store.setAlias(u.id, alias || null);
      } catch (e) {
        return back(c, "/me", { err: e instanceof DomainError && e.code === "alias_taken" ? t("alias.taken") : t("alias.invalid") });
      }
    }
    store.updateUser(u.id, { name });
    store.db.query("UPDATE users SET iban = ?, locale = ? WHERE id = ?").run(iban, loc, u.id);
    return back(c, "/me", { ok: translator(loc ?? c.get("locale"))("me.saved") });
  });

  app.post("/me/password", async (c) => {
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    if (!u.email && !u.alias) return back(c, "/me", { err: t("me.signin.noemail") });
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
      <Page {...base(c)} title={t("admin.title")} nav="admin" back="/" fab={{ href: "#new-account", label: t("admin.new"), icon: icons.personAdd, small: true }}>
        <Flash c={c} />
        {link && (
          <div class="card stack tonal-card" id="link">
            <h2 class="card-title">{t(reset ? "admin.reset.for" : "admin.link", { name: linkFor })}</h2>
            <p class="help">{t(reset ? "admin.reset.help" : "admin.link.help", { name: linkFor })}</p>
            <LinkBox url={link} t={t} qr={await qrSvg(link)} />
          </div>
        )}
        <div class="plain-list">
          {users.map((x) => (
            <details class="plain-item menu-row admin-row" id={`user-${x.id}`} open={open === x.id}>
              <summary>
                <span class="lead">
                  <Icon d={x.admin ? icons.adminPanelSettings : icons.person} />
                </span>
                <span class="li-main">
                  <span class="li-title">{x.name}</span>
                  <span class="li-sub wrap">{[x.email, x.alias, devicesText(store.devices(x.id).length), ...store.groupsOf(x.id).map((g) => g.name)].filter(Boolean).join(" · ")}</span>
                  {(x.admin || x.disabled) && (
                    <span class="chips">
                      {x.admin && <span class="chip assist">{t("admin.admin")}</span>}
                      {x.disabled && (
                        <span class="chip assist">
                          <Icon d={icons.block} size={18} />
                          {t("admin.disabled")}
                        </span>
                      )}
                    </span>
                  )}
                </span>
              </summary>
              <div class="menu stack">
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
                <form method="post" action={`/admin/users/${x.id}`} class="row">
                  <input type="hidden" name="action" value="alias" />
                  <label class="field grow">
                    <span>{t("alias")}</span>
                    <input name="alias" value={x.alias ?? ""} maxlength={32} autocapitalize="none" spellcheck={false} />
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
                  {!x.disabled && (x.email || x.alias) && (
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
        <section id="groups">
          <h2 class="section-title">{t("admin.groups")}</h2>
          <p class="pad t-body-s muted">{t("admin.groups.help")}</p>
          {groups.length === 0 ? (
            <Empty icon={icons.inbox} text={t("admin.groups.none")} />
          ) : (
            <div class="plain-list">
              {groups.map((g) => {
                const outside = users.filter((x) => !x.disabled && !g.users.some((m) => m.id === x.id));
                return (
                  <details class="plain-item two-line menu-row" id={`group-${g.id}`} open={open === g.id}>
                    <summary>
                      <span class="lead">
                        <Icon d={icons.groups} />
                      </span>
                      <span class="li-main">
                        <span class="li-title">{g.name}</span>
                        <span class="li-sub">{[membersText(t, g.users.length), ...g.users.map((m) => m.name)].join(" · ")}</span>
                      </span>
                    </summary>
                    <div class="menu stack">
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
          <details class="tab-action">
            <summary class="btn tonal">
              <Icon d={icons.groupAdd} />
              {t("admin.group.new")}
            </summary>
            <form method="post" action="/admin/groups" class="card row">
              <label class="field grow">
                <span>{t("admin.group.name")}</span>
                <input name="name" required maxlength={60} placeholder={t("admin.group.placeholder")} />
              </label>
              <button class="btn filled" type="submit">
                {t("create")}
              </button>
            </form>
          </details>
        </section>
        <section id="new-account" class="new-account">
          <h2 class="section-title">{t("admin.new")}</h2>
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
        case "alias":
          store.setAlias(u.id, String(f.get("alias") ?? "").trim() || null);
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
      const code = e instanceof DomainError ? e.code : "";
      const err = code === "alias_taken" ? tr(c)("alias.taken") : code === "invalid_alias" ? tr(c)("alias.invalid") : errMsg(e);
      return back(c, userRow(u.id), { err });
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
