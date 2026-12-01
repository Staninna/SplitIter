/** @jsxImportSource hono/jsx */
// Website routes: sign-in, pairing, home, new ledger, profile and admin. Ledger pages live in
// ledger.tsx. Forms post here; handlers append events through the same store as the API.

import { Hono, type Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import QRCode from "qrcode";
import { pairingUrl } from "../api";
import { DomainError } from "../domain";
import { COOKIE, clientIp, deviceName, type Env, normIban, rateLimited } from "../http";
import { pickLocale, type T, translator } from "../i18n";
import { format, isCurrency } from "../money";
import { ledgerSummary, people, peopleTotals } from "../present";
import { newId } from "../store";
import { normAccent, pageTheme } from "../theme";
import { Avatar, AvatarToggle, BalanceEnd, Empty, HeroCard, HeroChip, Icon, icons, moneyTone, Notice, Page, SectionHeader } from "./layout";
import { CurrencyDialog, CurrencyPill } from "./dialogs";
import { FormCard, IconBadge } from "./parts";
import { adminRoutes } from "./admin";
import { ledgerRoutes } from "./ledger";
import { profilePage } from "./profile";
import { tourPage } from "./tour";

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

/**
 * A page that isn't there (404) or that failed (500): what happened in plain words, with the way
 * back to the groups, or Try again, as the app's error state.
 */
export function errorPage(c: WebCtx, status: 404 | 500) {
  const t = tr(c);
  const lost = status === 404;
  // Try again loads the page once more; after a form, the page the form was on.
  const at = new URL(c.req.method === "GET" ? c.req.url : (c.req.header("referer") ?? "/"), c.req.url);
  return c.html(
    <Page {...base(c)} title={t(lost ? "error.notfound" : "error.title")} back="/">
      <Empty
        icon={lost ? icons.searchOff : icons.errorOutline}
        text={t(lost ? "error.notfound.text" : "error.failed")}
        action={lost ? { href: "/", label: t("error.home") } : { href: at.pathname + at.search, label: t("retry") }}
      />
    </Page>,
    status,
  );
}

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

/**
 * A refused form: the page again, with what was typed and why, in place of a redirect that would
 * drop it. The address bar keeps the form's page, so a reload starts it fresh.
 */
export async function refused(c: WebCtx, page: Promise<Response> | Response) {
  const res = await page;
  res.headers.set("HX-Push-Url", "false");
  return res;
}

/** The message from back(), or `err` when a form comes back with what was typed in it. */
export function Flash({ c, err: typedErr }: { c: WebCtx; err?: string }) {
  const err = typedErr ?? c.req.query("err");
  const ok = c.req.query("ok");
  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      {ok && <Notice kind="ok">{ok}</Notice>}
    </>
  );
}

/**
 * A refused change in the reader's language. The domain's messages are the API's, in English;
 * the ones a website form can meet are translated here, the rest keep their English detail.
 */
export function errMsg(e: unknown, t: T): string {
  if (!(e instanceof DomainError)) return t("error.title");
  const length = e.message.match(/^\w+ must be (\d+) to (\d+) characters$/);
  if (length) return t("error.length", { min: length[1], max: length[2] });
  if (e.code === "not_visible") return t("error.notvisible");
  if (e.code === "forbidden") return t("error.forbidden");
  if (e.code === "invalid_link") return t("pay.link.invalid");
  if (e.code === "too_much") return t("pay.toomuch");
  if (e.code === "nothing_owed") return t("pay.nothing");
  if (e.code === "archived") return t("archived.notice");
  const english = t("error.title") === translator("en")("error.title");
  return english ? e.message : `${t("error.title")}: ${e.message}`;
}

export async function qrSvg(text: string): Promise<string> {
  // As the app draws it (ZXing): black on white, a two-module margin, error correction M.
  return QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } });
}

function signIn(c: WebCtx, token: string) {
  const secure = c.get("config").publicUrl.startsWith("https://");
  setCookie(c, COOKIE, token, { httpOnly: true, secure, sameSite: "Lax", path: "/", maxAge: 400 * 86400 });
}

/**
 * The welcome pages (the app's WelcomeScreen): its mark, the name in display type, a line of text
 * and the page's own form under it.
 */
function Hero({ title, text, small, children }: { title: string; text?: string; small?: boolean; children?: any }) {
  return (
    <section class="welcome">
      <span class="welcome-art" aria-hidden="true">
        <span class="w-clover sh-clover4leaf"></span>
        <span class="w-sun sh-sunny"></span>
        <span class="w-dot"></span>
        <span class="w-cookie sh-cookie9sided">€</span>
      </span>
      <h1 class={small ? "welcome-title small" : "welcome-title"}>{title}</h1>
      {text && <p class="welcome-text">{text}</p>}
      {children}
    </section>
  );
}

/**
 * An outlined field with a leading icon, as the welcome pages draw them. A label too long for one
 * line wraps, as the app's does; `err` replaces the help under it.
 */
function WelcomeField(p: { label: string; icon: string; help?: string; err?: string; children: any }) {
  return (
    <label class={p.err ? "field with-icon long-label invalid" : "field with-icon long-label"}>
      <span>{p.label}</span>
      {p.children}
      <Icon d={p.icon} />
      {(p.err || p.help) && <small class="supporting">{p.err ?? p.help}</small>}
    </label>
  );
}

/**
 * Sign in (the app's WelcomeScreen): paste a pairing link, or an email or username and the
 * password. `typed` is a refused sign-in: the password tab again with what was typed and why.
 */
function loginPage(c: WebCtx, typed?: { login: string; err: string }) {
  const t = tr(c);
  const email = !!typed || c.req.query("mode") === "email";
  const origin = new URL(c.get("config").publicUrl).origin;
  return c.html(
    <Page {...base(c)} title={t("login.title")} nav={null} bare>
      <Hero title={t("app")} text={t("welcome.text")}>
        {!typed && <Flash c={c} />}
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
            <WelcomeField label={t("welcome.link")} icon={icons.link}>
              <input name="link" inputmode="url" autocomplete="off" required placeholder={origin + "/invite/…"} />
            </WelcomeField>
          </div>
          <button class="btn filled wide" type="submit">
            {t("welcome.pair")}
          </button>
          <p class="welcome-hint">{t("welcome.hint")}</p>
        </form>
        <form method="post" action="/login" class="welcome-mode by-email" hx-boost="false">
          <div class="welcome-card">
            {/* The app asks which server; here it is this one, shown as the app shows it. */}
            <label class="field">
              <span>{t("login.server")}</span>
              <input value={origin} readonly tabindex={-1} aria-readonly="true" />
            </label>
            <WelcomeField label={t("login.name")} icon={icons.email}>
              <input name="login" value={typed?.login ?? ""} autocomplete="username" autocapitalize="none" spellcheck={false} required />
            </WelcomeField>
            <WelcomeField label={t("login.password")} icon={icons.lock} err={typed?.err}>
              <input type="password" name="password" autocomplete="current-password" required autofocus={!!typed} />
            </WelcomeField>
          </div>
          <button class="btn filled wide" type="submit">
            {t("login.button")}
          </button>
          <p class="welcome-hint">{t("login.help")}</p>
        </form>
      </Hero>
    </Page>,
  );
}

type SetupField = "email" | "alias" | "password" | "other";

/**
 * Finish setting up (the app's SetupScreen): an email, unless an admin set one, which shows
 * read-only; a username; a password; and signing out. `typed` is a refused setup: what was
 * typed, and the reason under the field it is about.
 */
function setupPage(c: WebCtx, typed?: { email: string; alias: string; field: SetupField; err: string }) {
  const t = tr(c);
  const u = c.get("user");
  const err = (f: SetupField) => (typed?.field === f ? typed.err : undefined);
  return c.html(
    // No signed-in page scripts here: live updates and push answer 403 until setup is done.
    <Page {...base(c)} user={null} title={t("setup.title")} nav={null} bare>
      <Hero title={t("setup.title")} text={t("setup.text", { name: u.name })} small>
        {typed ? err("other") && <Notice kind="error">{err("other")}</Notice> : <Flash c={c} />}
        <form method="post" action="/setup" class="welcome-mode" hx-boost="false">
          <div class="welcome-card">
            {u.email ? (
              <WelcomeField label={t("login.email")} icon={icons.email}>
                <input type="email" value={u.email} readonly autocomplete="username" />
              </WelcomeField>
            ) : (
              <WelcomeField label={t("setup.email")} icon={icons.email} err={err("email")}>
                <input type="email" name="email" value={typed?.email ?? ""} autocomplete="email" autofocus={typed?.field === "email"} />
              </WelcomeField>
            )}
            <WelcomeField label={u.email ? t("alias") : t("setup.alias")} icon={icons.person} help={t("alias.rule")} err={err("alias")}>
              <input
                name="alias"
                value={typed?.alias ?? u.alias ?? ""}
                maxlength={32}
                autocomplete={u.email ? "off" : "username"}
                autocapitalize="none"
                spellcheck={false}
                autofocus={typed?.field === "alias"}
              />
            </WelcomeField>
            <WelcomeField label={t("login.password")} icon={icons.lock} help={t("me.password.rule")} err={err("password")}>
              <input type="password" name="password" minlength={8} maxlength={200} autocomplete="new-password" required autofocus={typed?.field === "password"} />
            </WelcomeField>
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
}

/** Where the Android app is released. */
const RELEASES = "Staninna/SplitIter";
let apk: { url: string; at: number } | null = null;

/** The download address of the newest release's APK, asked of GitHub at most once an hour once known. */
async function latestApk(): Promise<string> {
  if (apk && Date.now() - apk.at < 3600_000) return apk.url;
  const page = `https://github.com/${RELEASES}/releases/latest`;
  try {
    const r = await fetch(`https://api.github.com/repos/${RELEASES}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "SplitIter" },
      signal: AbortSignal.timeout(5000),
    });
    const asset = r.ok ? ((await r.json()) as { assets?: { name: string; browser_download_url: string }[] }).assets?.find((a) => a.name.endsWith(".apk")) : undefined;
    if (asset) apk = { url: asset.browser_download_url, at: Date.now() };
  } catch {
    // GitHub didn't answer: the release page has the APK too, one tap further.
  }
  return apk?.url ?? page;
}

export function web() {
  const app = new Hono<Env>();

  // ---- signed out ---------------------------------------------------------------------------------
  app.get("/login", (c) => {
    if (c.get("user")) return c.redirect("/", 303);
    return loginPage(c);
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
    const typed = String(f.get("login") ?? f.get("email") ?? "");
    const login = typed.trim().toLowerCase();
    // A refused sign-in keeps what was typed, with the reason under the password, as in the app.
    const refuse = (err: string) => refused(c, loginPage(c, { login: typed, err }));
    if (rateLimited("login:" + clientIp(c), 10) || rateLimited("login:" + login, 10)) return refuse(t("login.slow"));
    const r = await c.get("store").login(login, String(f.get("password") ?? ""), deviceName(c.req.header("user-agent")));
    if (!r) return refuse(t("login.wrong"));
    signIn(c, r.token);
    return c.redirect("/", 303);
  });

  app.post("/logout", (c) => {
    const d = c.get("device");
    if (d) c.get("store").revokeDevice(d.id);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.redirect("/login", 303);
  });

  // The join page: who invited you and what SplitIter is, then the app or this browser. Looking
  // uses nothing; only "Use in browser" pairs.
  app.get("/invite/:token", (c) => {
    const t = tr(c);
    const token = c.req.param("token");
    const info = c.get("store").inviteInfo(token);
    const u = info?.user;
    const title = !u ? t("app") : u.has_password ? t("invite.device.title", { name: u.name }) : info.by ? t("invite.title", { admin: info.by }) : t("invite.title.nobody");
    return c.html(
      <Page {...base(c)} title={t("pair.title")} nav={null} bare>
        <Hero title={title} text={u ? (u.has_password ? t("invite.device.text") : t("invite.text", { name: u.name })) : undefined} small>
          {u ? (
            <div class="welcome-mode join-buttons">
              <form method="post" action={`/invite/${token}`} hx-boost="false">
                <button class="btn filled wide" type="submit">
                  {t("invite.browser")}
                </button>
              </form>
              <a class="btn tonal wide" href="/android" hx-boost="false">
                <Icon d={icons.android} size={20} />
                {t("invite.getapp")}
              </a>
              <p class="welcome-hint">{t("invite.hint")}</p>
            </div>
          ) : (
            <Notice kind="error">{t("pair.invalid")}</Notice>
          )}
        </Hero>
      </Page>,
    );
  });

  app.post("/invite/:token", (c) => {
    if (rateLimited("pair:" + clientIp(c), 20)) return c.text(tr(c)("login.slow"), 429);
    const r = c.get("store").redeemInvite(c.req.param("token"), deviceName(c.req.header("user-agent")));
    if (!r) return c.redirect(`/invite/${c.req.param("token")}`, 303);
    signIn(c, r.token);
    // Someone new chooses how to sign in first.
    return c.redirect(r.user.has_password ? "/?welcome=1" : "/setup", 303);
  });

  // "Get the Android app": the APK of the newest GitHub release, or its page when GitHub can't say.
  app.get("/android", async (c) => c.redirect(await latestApk(), 302));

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
    if (rateLimited("reset:" + clientIp(c), 20)) return c.text(tr(c)("login.slow"), 429);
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
    if (c.get("user").has_password) return c.redirect("/", 303);
    return setupPage(c);
  });

  app.post("/setup", async (c) => {
    const t = tr(c);
    const u = c.get("user");
    if (u.has_password) return c.redirect("/", 303);
    const f = await c.req.formData();
    const typed = { email: String(f.get("email") ?? ""), alias: String(f.get("alias") ?? "") };
    // A refused setup comes back with what was typed and the reason under its field.
    const refuse = (field: SetupField, err: string) => refused(c, setupPage(c, { ...typed, field, err }));
    if (rateLimited("password:" + u.id, 10)) return refuse("other", t("login.slow"));
    const fields: Record<string, [SetupField, string]> = {
      invalid_email: ["email", t("email.invalid")],
      email_taken: ["email", t("admin.email.taken")],
      invalid_alias: ["alias", t("alias.invalid")],
      alias_taken: ["alias", t("alias.taken")],
      name_required: ["alias", t("setup.needname")],
      invalid_password: ["password", t("me.password.short")],
    };
    try {
      await c.get("store").finishSetup(u.id, { ...typed, password: String(f.get("password") ?? "") });
    } catch (e) {
      const [field, err] = (e instanceof DomainError && fields[e.code]) || ["other", errMsg(e, t)];
      return refuse(field, err);
    }
    return c.redirect("/?welcome=1", 303);
  });

  // ---- the first-run tour -------------------------------------------------------------------------
  app.get("/tour", (c) => tourPage(c));

  // Skip and Get started: the first time it is seen for good, on every device; a replay from the
  // profile changes nothing and goes back there.
  app.post("/tour", async (c) => {
    const f = await c.req.formData().catch(() => null);
    if (f?.get("from") === "me") return c.redirect("/me", 303);
    c.get("store").setTourSeen(c.get("user").id, true);
    return c.redirect("/", 303);
  });

  // ---- home -----------------------------------------------------------------------------------------
  app.get("/", (c) => {
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const u = c.get("user");
    // Once setup is done, the first home page is the tour, as in the app.
    if (!u.tour_seen) return c.redirect("/tour", 303);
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
    // No group at all: the empty state's button is the way in, without the hero of zeros or the FAB.
    if (all.length === 0)
      return c.html(
        <Page {...base(c)} title={t("app")} subtitle={u.name} nav="home" actions={actions}>
          {c.req.query("welcome") && <Notice kind="ok">{t("pair.done")}</Notice>}
          <Flash c={c} />
          <div class="home-empty">
            <Empty icon={icons.groups} title={t("home.empty.title")} text={t("home.empty")} action={{ href: "/new", label: t("home.empty.button"), id: "home-start" }} />
          </div>
        </Page>,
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
        {/* Only archived groups: the FAB starts a new one. */}
        {active.length === 0 && <Empty icon={icons.groups} title={t("home.empty.title")} text={t("home.empty")} />}
        {active.length > 0 && <div class="list">{active.map((l) => <Row l={l} />)}</div>}
        {archived.length > 0 && (
          <details class="list archived">
            <summary class="list-item">
              <Icon d={icons.inventory2} />
              <span class="li-main">
                <span class="li-title">{t("home.archived", { n: archived.length })}</span>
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
  app.get("/new", (c) => newLedger(c, c.req.query("kind") === "direct" ? "direct" : "group"));

  /** The new-ledger page; `typed` is a refused one, shown with what was typed and why. */
  function newLedger(c: WebCtx, kind: "group" | "direct", typed?: { f: FormData; err: string }) {
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const u = c.get("user");
    const others = store.pickable(u.id);
    const was = (k: string) => (typed ? String(typed.f.get(k) ?? "") : "");
    const picked = new Set(typed ? typed.f.getAll("users").map(String) : []);
    // The currency picker's choice comes back in the address.
    const asked = typed ? undefined : c.req.query("currency");
    const currency = (typed && was("currency")) || (isCurrency(asked) ? asked : "EUR");
    const page = typed ? `/new?kind=${kind}` : c.req.url;
    const help = (k: "group" | "direct") => (
      <div class={`new-intro only-${k}`}>
        <IconBadge icon={k === "group" ? icons.groups : icons.person} shape="cookie9Sided" tone="primary" size={64} />
        <p class="t-body-m">{t(k === "group" ? "new.group.help" : "new.direct.help")}</p>
      </div>
    );
    return c.html(
      <Page {...base(c)} title={t("new.title")} nav={null} back="/">
        <Flash c={c} err={typed?.err} />
        <form method="post" action="/new" class="new-form" id="new-form">
          {/* The kind switches in place, as the app's buttons do; the address names it too. */}
          <fieldset class="segmented">
            <legend class="sr-only">{t("new.title")}</legend>
            {(["group", "direct"] as const).map((k) => (
              <label class="seg">
                <input type="radio" name="kind" value={k} checked={k === kind} />
                <span>{t(k === "group" ? "new.group" : "new.direct")}</span>
              </label>
            ))}
          </fieldset>
          <FormCard>
            {help("group")}
            {help("direct")}
            <label class="field round new-name only-group">
              <span>{t("new.name")}</span>
              <input name="name" maxlength={100} value={was("name")} autocomplete="off" />
            </label>
            <div class="currency-row">
              <span class="currency-label">{t("new.currency")}</span>
              <input type="hidden" name="currency" value={currency} />
              <CurrencyPill t={t} here={page} value={currency} />
            </div>
          </FormCard>
          <FormCard title={t("new.members")} class="only-group">
            <div class="toggles">
              {/* You are always in it. */}
              <AvatarToggle name={u.name} label={u.name} input="checkbox" field="me" value={u.id} checked fixed />
              {others.map((o) => (
                <AvatarToggle name={o.name} label={o.name} input="checkbox" field="users" value={o.id} checked={picked.has(o.id)} />
              ))}
            </div>
            {others.length === 0 && <NobodyToPick t={t} />}
          </FormCard>
          <FormCard title={t("new.with")} class="only-direct">
            {others.length === 0 && <NobodyToPick t={t} />}
            <div class="toggles">
              {others.map((o) => (
                <AvatarToggle name={o.name} label={o.name} input="radio" field="with" value={o.id} checked={was("with") === o.id} />
              ))}
            </div>
          </FormCard>
          <div class="form-bar">
            <button class="btn filled wide create-btn" type="submit">
              <Icon d={icons.add} size={24} />
              {t("create")}
            </button>
          </div>
        </form>
        {!typed && c.req.query("dialog") === "currency" && <CurrencyDialog t={t} locale={locale} here={page} />}
      </Page>,
    );
  }

  app.post("/new", async (c) => {
    const store = c.get("store");
    const u = c.get("user");
    const f = await c.req.formData();
    const kind = f.get("kind") === "direct" ? "direct" : "group";
    const currency = String(f.get("currency") ?? "EUR");
    const refuse = (err: string) => refused(c, newLedger(c, kind, { f, err }));
    if (!isCurrency(currency)) return refuse(tr(c)("new.currency.invalid"));
    if (kind === "group" && !String(f.get("name") ?? "").trim()) return refuse(tr(c)("new.name.need"));
    const members: { id: string; name: string; user: string | null }[] = [{ id: newId(), name: u.name, user: u.id }];
    if (kind === "group") {
      for (const id of f.getAll("users")) {
        const o = store.user(String(id));
        if (o && !o.disabled && o.id !== u.id) members.push({ id: newId(), name: o.name, user: o.id });
      }
    } else {
      const w = String(f.get("with") ?? "");
      const o = w ? store.user(w) : null;
      if (!o || o.disabled || o.id === u.id) return refuse(tr(c)("new.with.need"));
      members.push({ id: newId(), name: o.name, user: o.id });
    }
    const id = newId();
    try {
      store.append(id, { id: newId(), type: "ledger.created", data: { kind, name: String(f.get("name") ?? ""), currency, members } }, u.id);
    } catch (e) {
      return refuse(errMsg(e, tr(c)));
    }
    return c.redirect(`/l/${id}`, 303);
  });

  // ---- profile --------------------------------------------------------------------------------------
  app.get("/me", (c) => profilePage(c));

  app.post("/me/accent", async (c) => {
    const t = tr(c);
    const f = await c.req.formData();
    let accent: string | null = null;
    if (!f.get("reset")) {
      const custom = String(f.get("custom") ?? "");
      // Without script, changing the colour picker doesn't select its radio button, so a changed
      // picker counts as choosing it.
      const pick = custom && custom !== String(f.get("custom_was") ?? custom) ? "custom" : String(f.get("accent") ?? "");
      // Phone colours: the ones a phone sent, shown again. A browser can't read a wallpaper.
      if (pick === "system") {
        if (!c.get("store").selectSystemColours(c.get("user").id)) return back(c, "/me#colour", { err: t("me.colour.phone.none") });
        return back(c, "/me#colour", { ok: t("me.colour.saved") });
      }
      // With phone colours on and no phone swatch sent, saving without a pick keeps them.
      if (f.get("accent") === null && pick !== "custom") return back(c, "/me#colour");
      if (pick) {
        accent = normAccent(pick === "custom" ? custom : pick);
        if (!accent) {
          if (pick === "custom") return refused(c, profilePage(c, { dialog: "colour", value: custom.replace(/^#/, ""), err: t("me.colour.invalid") }));
          return back(c, "/me#colour", { err: t("me.colour.invalid") });
        }
      }
    }
    // The default seed is the default theme; no accent sheet needed for it. Either replaces system colours.
    if (accent === ACCENTS[0].hex) accent = null;
    c.get("store").setSeed(c.get("user").id, accent);
    return back(c, "/me#colour", { ok: t("me.colour.saved") });
  });

  // The name and IBAN dialogs post one field each; a refused one comes back in its dialog.
  app.post("/me", async (c) => {
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    const f = await c.req.formData();
    // Both are checked before either is stored, so a refused one changes nothing.
    const change: { name?: string; iban?: string | null } = {};
    if (f.has("name")) {
      const typed = String(f.get("name") ?? "");
      change.name = typed.trim();
      if (change.name.length < 1 || change.name.length > 60) return refused(c, profilePage(c, { dialog: "name", value: typed, err: t("me.name.invalid") }));
    }
    if (f.has("iban")) {
      const typed = String(f.get("iban") ?? "");
      change.iban = typed.trim() ? normIban(typed.trim()) : null;
      if (typed.trim() && !change.iban) return refused(c, profilePage(c, { dialog: "iban", value: typed, err: t("me.iban.invalid") }));
    }
    if (f.has("alias")) {
      const typed = String(f.get("alias") ?? "");
      const refuse = (err: string) => refused(c, profilePage(c, { dialog: "alias", value: typed, err }));
      // Keep one way to sign in with the password.
      if (!typed.trim() && !u.email && u.alias) return refuse(t("alias.required"));
      try {
        // Checked before it is stored, so a refused one changes nothing.
        store.setAlias(u.id, typed.trim() || null);
      } catch (e) {
        return refuse(e instanceof DomainError && e.code === "alias_taken" ? t("alias.taken") : t("alias.invalid"));
      }
    }
    store.updateUser(u.id, change);
    return back(c, "/me", { ok: t("me.saved") });
  });

  app.post("/me/language", async (c) => {
    const locale = String((await c.req.formData()).get("locale") ?? "");
    const loc = locale === "en" || locale === "nl" ? locale : null;
    c.get("store").updateUser(c.get("user").id, { locale: loc });
    return back(c, "/me", { ok: translator(loc ?? pickLocale(null, c.req.header("accept-language")))("me.saved") });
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

  app.post("/me/devices/:id/rename", async (c) => {
    const t = tr(c);
    const typed = String((await c.req.formData()).get("name") ?? "");
    const name = typed.trim();
    const id = c.req.param("id");
    if (name.length < 1 || name.length > 80) return refused(c, profilePage(c, { dialog: "device", device: id, value: typed, err: t("me.device.name.invalid") }));
    c.get("store").renameDevice(id, c.get("user").id, name);
    return back(c, "/me", { ok: t("me.saved") });
  });

  app.post("/me/devices/:id/revoke", (c) => {
    c.get("store").revokeDevice(c.req.param("id"), c.get("user").id);
    return back(c, "/me");
  });

  app.route("/admin", adminRoutes());
  app.route("/l", ledgerRoutes());
  return app;
}
