/** @jsxImportSource hono/jsx */
// Admin pages, copies of the app's AdminScreen (accounts and groups), AdminUserScreen (one
// account) and AdminGroupScreen (one group), with the forms they post. Admins only.

import { Hono } from "hono";
import { pairingUrl, resetUrl } from "../api";
import { DomainError } from "../domain";
import type { Env } from "../http";
import { type Locale, type T, translator } from "../i18n";
import { type Status, statusOf, type Group, type User } from "../store";
import { closeHref, ConfirmDialog, Dialog, DialogActions, LinkDialog, openHref, TextInputDialog } from "./dialogs";
import { Avatar, Empty, HeroCard, HeroChip, Icon, icons, mediumDate, mediumDateTime, Page, SectionHeader } from "./layout";
import { ActionRow, AvatarStack, FormCard, IconBadge, Row, Switch, TagPill } from "./parts";
import { back, base, errMsg, Flash, membersText, qrSvg, refused, tr, type WebCtx } from "./routes";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const userUrl = (id: string) => `/admin/u/${encodeURIComponent(id)}`;
const groupUrl = (id: string) => `/admin/g/${encodeURIComponent(id)}`;
const plural = (t: T, key: string, n: number) => t(n === 1 ? `${key}.one` : key, { n });

/** A pairing or reset link made for someone, shown in the app's LinkDialog. */
async function MadeLink({ c, t, close }: { c: WebCtx; t: T; close: string }) {
  const link = c.req.query("link");
  if (!link) return null;
  const reset = c.req.query("kind") === "reset";
  const name = c.req.query("for") ?? "";
  return (
    <LinkDialog
      t={t}
      close={close}
      title={t(reset ? "admin.reset.for" : "admin.link", { name })}
      explain={t(reset ? "admin.reset.help" : "admin.link.help", { name })}
      url={link}
      qr={await qrSvg(link)}
    />
  );
}

/** Where someone stands, as a pill beside the name: invited, joined and when they were last seen, or disabled. */
function StatusPill({ t, status, lastSeen, locale, id }: { t: T; status: Status; lastSeen: string | null; locale: Locale; id: string }) {
  const [tone, text] =
    status === "disabled"
      ? ["neg", t("admin.disabled")]
      : status === "invited"
        ? ["tertiary", t("status.invited")]
        : ["zero", lastSeen ? t("status.joined", { when: mediumDate(lastSeen, locale) }) : t("status.joined.never")];
  return (
    <span class={`tag-pill tone-${tone}`} id={id}>
      {text}
    </span>
  );
}

/** An account in the list: avatar, name with its Admin and status pills, email and devices, groups. */
function UserRow({ t, u, devices, groups, lastSeen, locale }: { t: T; u: User; devices: number; groups: { id: string; name: string }[]; lastSeen: string | null; locale: Locale }) {
  return (
    <Row
      href={userUrl(u.id)}
      class={u.disabled ? "user-row disabled" : "user-row"}
      id={`user-${u.id}`}
      lead={<Avatar name={u.name} id={u.id} size={44} tone={u.disabled ? "zero" : undefined} />}
      title={
        <span class="title-pills">
          <span class="name">{u.name}</span>
          {u.admin && <TagPill tone="primary">{t("admin.admin")}</TagPill>}
          <StatusPill t={t} status={statusOf(u)} lastSeen={lastSeen} locale={locale} id={`status-${u.id}`} />
        </span>
      }
      sub={
        <span class="sub-stack">
          <span class="sub-line">{[u.email, u.alias, plural(t, "admin.devices", devices)].filter(Boolean).join(" · ")}</span>
          {groups.length > 0 && (
            <span class="pill-row">
              {groups.map((g) => (
                <TagPill tone="zero">{g.name}</TagPill>
              ))}
            </span>
          )}
        </span>
      }
    />
  );
}

/**
 * Send invite: the ready-made message for this person in the language the admin picks, their own
 * to start with. Send opens the browser's share sheet, or copies where there is none.
 */
function SendDialog({ t, close, here, name, admin, url, lang }: { t: T; close: string; here: string; name: string; admin: string; url: string; lang: Locale }) {
  const message = translator(lang)("invite.message", { name, admin, url });
  const languages: [Locale, string][] = [
    ["en", "English"],
    ["nl", "Nederlands"],
  ];
  return (
    <Dialog t={t} close={close} icon={icons.send} title={t("invite.send")} class="send-dialog" id="send">
      <p class="dialog-label">{t("invite.send.language")}</p>
      <nav class="segmented send-language" aria-label={t("invite.send.language")}>
        {languages.map(([code, label]) => (
          <a class={code === lang ? "seg active" : "seg"} href={openHref(here, "send", { lang: code })} aria-current={code === lang ? "true" : undefined} lang={code}>
            <span>{label}</span>
          </a>
        ))}
      </nav>
      <textarea class="link-url invite-message" readonly rows={4} aria-label={t("invite.send")} spellcheck={false} lang={lang}>
        {message}
      </textarea>
      <button class="btn tonal send-copy" type="button" data-copy={message} data-copied={t("invite.copied")}>
        <Icon d={icons.contentCopy} size={18} />
        {t("copy")}
      </button>
      <div class="dialog-actions">
        <a class="btn text" href={close}>
          {t("close")}
        </a>
        <button class="btn filled" type="button" data-send={message} data-copied={t("invite.copied")} id="send-button">
          <Icon d={icons.send} size={18} />
          {t("invite.send.button")}
        </button>
      </div>
    </Dialog>
  );
}

export function adminRoutes() {
  const admin = new Hono<Env>();
  admin.use("*", async (c, next) => {
    // Someone who types the address gets the site's own page, as for a ledger they are not in.
    if (!c.get("user").admin)
      return c.html(
        <Page {...base(c)} title={tr(c)("admin.title")} nav="home" back="/">
          <Empty icon={icons.lock} text={tr(c)("error.forbidden")} />
        </Page>,
        403,
      );
    await next();
  });

  // ---- accounts and groups --------------------------------------------------------------------------
  admin.get("/", (c) => accountsPage(c));

  /** `typed` is a refused new account or group: its dialog again, with what was typed and why. */
  async function accountsPage(c: WebCtx, typed?: { dialog: "new" | "group"; f: FormData; err: string }) {
    const t = tr(c);
    const store = c.get("store");
    const users = store.usersByStatus();
    const groups = store.groups();
    const here = c.req.method === "GET" ? c.req.url : "/admin";
    const close = closeHref(here, ["link", "for", "kind"]);
    const dialog = typed?.dialog ?? c.req.query("dialog");
    const was = (k: string) => (typed ? String(typed.f.get(k) ?? "") : "");
    const admins = users.filter((u) => u.admin).length;
    const disabled = users.filter((u) => u.disabled).length;
    return c.html(
      <Page {...base(c)} title={t("admin.title")} nav="admin" back="/" fab={{ href: openHref(here, "new"), label: t("admin.new"), icon: icons.personAdd }}>
        {!typed && <Flash c={c} />}
        <HeroCard tone="secondary" deco="clover8leaf" class="admin-hero">
          <span class="hero-title">{plural(t, "admin.accounts", users.length)}</span>
          <span class="hero-chips">
            <HeroChip icon={icons.groups}>{plural(t, "admin.groups.count", groups.length)}</HeroChip>
            {admins > 0 && <HeroChip icon={icons.adminPanelSettings}>{`${t("admin.admin")}: ${admins}`}</HeroChip>}
            {disabled > 0 && <HeroChip icon={icons.block}>{`${t("admin.disabled")}: ${disabled}`}</HeroChip>}
          </span>
        </HeroCard>
        <SectionHeader>{t("admin.title")}</SectionHeader>
        {users.length === 0 ? (
          <Empty icon={icons.person} text={t("admin.none")} />
        ) : (
          <div class="list">
            {users.map((u) => (
              <UserRow t={t} u={u} devices={store.devices(u.id).length} groups={store.groupsOf(u.id)} lastSeen={store.lastSeen(u.id)} locale={c.get("locale")} />
            ))}
          </div>
        )}
        <SectionHeader id="groups">{t("admin.groups")}</SectionHeader>
        <p class="section-help">{t("admin.groups.help")}</p>
        <ActionRow icon={icons.groupAdd} title={t("admin.group.new")} href={openHref(here, "group")} id="group-new" />
        {groups.length === 0 ? (
          <Empty icon={icons.groups} title={t("admin.groups.none.title")} text={t("admin.groups.none")} />
        ) : (
          <div class="list groups-list">
            {groups.map((g) => (
              <Row
                href={groupUrl(g.id)}
                id={`group-${g.id}`}
                lead={<Avatar name={g.name} id={g.id} letters={2} size={44} />}
                title={g.name}
                sub={membersText(t, g.users.length)}
                end={<AvatarStack people={g.users} />}
              />
            ))}
          </div>
        )}

        {dialog === "new" && (
          <Dialog t={t} close={close} icon={icons.personAdd} title={t("admin.new")}>
            <form method="post" action="/admin/users" id="dialog-form" class="dialog-fields tight" autocomplete="off">
              <label class="field">
                <span>{t("admin.name")}</span>
                <input name="name" required maxlength={60} value={was("name")} />
              </label>
              <label class={typed?.err ? "field long-label invalid" : "field long-label"}>
                <span>{t("admin.email.optional")}</span>
                <input type="email" name="email" value={was("email")} />
                {typed?.err && <small class="supporting">{typed.err}</small>}
              </label>
              <label class="switch-box">
                <Icon d={icons.adminPanelSettings} />
                <span class="grow">{t("admin.makeadmin")}</span>
                <input type="checkbox" name="admin" value="1" class="switch" checked={was("admin") === "1"} />
              </label>
              <p class="dialog-help">{t("admin.new.help")}</p>
            </form>
            <DialogActions t={t} close={close} confirm={t("create")} form="dialog-form" />
          </Dialog>
        )}
        {dialog === "group" && (
          <TextInputDialog t={t} close={close} icon={icons.groupAdd} title={t("admin.group.new")} label={t("admin.group.name")} name="name" value={was("name")} error={typed?.err} action="/admin/groups" />
        )}
        <MadeLink c={c} t={t} close={close} />
      </Page>,
    );
  }

  admin.post("/users", async (c) => {
    const store = c.get("store");
    const t = tr(c);
    const f = await c.req.formData();
    const refuse = (err: string) => refused(c, accountsPage(c, { dialog: "new", f, err }));
    const name = String(f.get("name") ?? "").trim();
    if (name.length < 1 || name.length > 60) return refuse(t("me.name.invalid"));
    const email = String(f.get("email") ?? "").trim();
    if (email && !EMAIL.test(email)) return refuse(t("admin.email.invalid"));
    if (email && store.userByEmail(email)) return refuse(t("admin.email.taken"));
    // Checked before the account exists, so a bad email doesn't leave a half-made account behind.
    const u = store.createUser(name, f.get("admin") === "1");
    if (email) store.setEmail(u.id, email);
    store.createInvite(u.id, "pair", c.get("user").id);
    // On to their page, with their invite open to send.
    return c.redirect(`${userUrl(u.id)}?dialog=invite`, 303);
  });

  admin.post("/groups", async (c) => {
    const f = await c.req.formData();
    const name = String(f.get("name") ?? "").trim();
    if (name.length < 1 || name.length > 60) return refused(c, accountsPage(c, { dialog: "group", f, err: tr(c)("admin.group.invalid") }));
    c.get("store").createGroup(name);
    return back(c, "/admin#groups");
  });

  // ---- one account -------------------------------------------------------------------------------
  admin.get("/u/:id", (c) => userPage(c));

  /** One account's page; `typed` is a refused name, email or username, shown with what was typed and why. */
  async function userPage(c: WebCtx, typed?: { field: "name" | "email" | "alias"; value: string; err: string }) {
    const t = tr(c);
    const store = c.get("store");
    const me = c.get("user");
    const u = store.user(c.req.param("id") ?? "");
    // A refused form comes back from its POST address; links on the page start from the page's own.
    const here = c.req.method === "GET" ? c.req.url : userUrl(u?.id ?? "");
    const close = closeHref(here, ["link", "for", "kind", "d", "lang"]);
    if (!u)
      return c.html(
        <Page {...base(c)} title={t("admin.title")} nav="admin" back="/admin">
          <Empty icon={icons.person} text={t("admin.user.missing")} />
        </Page>,
        404,
      );
    const devices = store.devices(u.id);
    const mine = store.groupsOf(u.id);
    const others = store.groups().filter((g) => !mine.some((m) => m.id === g.id));
    const self = u.id === me.id;
    const dialog = c.req.query("dialog");
    const invited = statusOf(u) === "invited";
    const pending = invited ? store.pendingInvite(u.id) : null;
    const inviteUrl = pending ? pairingUrl(c.get("config").publicUrl, pending.token) : null;
    const inviter = pending?.invited_by ? store.user(pending.invited_by) : null;
    // The language of the invite message: the one picked, or the admin's own.
    const picked = c.req.query("lang");
    const lang: Locale = picked === "en" || picked === "nl" ? picked : c.get("locale");
    const revoking = dialog === "revoke" ? devices.find((d) => d.id === c.req.query("d")) : undefined;
    const act = (action: string) => ({ action: `/admin/users/${u.id}`, fields: { action } });
    return c.html(
      <Page {...base(c)} title={u.name} nav="admin" back="/admin">
        <Flash c={c} err={typed?.err} />
        <HeroCard tone={u.disabled ? "zero" : "primary"} deco="cookie12sided" class="person-hero">
          <span class="hero-person">
            <Avatar name={u.name} id={u.id} size={72} tone={u.disabled ? "container" : "strong-primary"} />
            <span class="hero-person-text">
              <span class="hero-name">{u.name}</span>
              {u.email && <span class="hero-email">{u.email}</span>}
            </span>
          </span>
          <span class="hero-chips">
            <HeroChip icon={icons.smartphone}>{plural(t, "admin.devices", devices.length)}</HeroChip>
            {u.admin && <HeroChip icon={icons.adminPanelSettings}>{t("admin.admin")}</HeroChip>}
            {u.disabled && <HeroChip icon={icons.block}>{t("admin.disabled")}</HeroChip>}
          </span>
        </HeroCard>

        {invited && (
          <>
            <SectionHeader>{t("invite.card")}</SectionHeader>
            <FormCard class="invite-card">
              {pending ? (
                <>
                  <p class="card-text">{t("invite.pending", { name: u.name })}</p>
                  <p class="card-help">
                    {inviter
                      ? t("invite.made", { date: mediumDate(pending.created_at, c.get("locale")), admin: inviter.name })
                      : t("invite.made.nobody", { date: mediumDate(pending.created_at, c.get("locale")) })}
                  </p>
                  <div class="button-row">
                    <a class="btn filled" href={openHref(here, "invite")} id="invite-show">
                      <Icon d={icons.qrCode2} size={18} />
                      {t("invite.show")}
                    </a>
                    <a class="btn tonal" href={openHref(here, "send")} id="invite-send">
                      <Icon d={icons.send} size={18} />
                      {t("invite.send")}
                    </a>
                    <a class="btn text danger" href={openHref(here, "cancel")} id="invite-cancel">
                      {t("invite.cancel")}
                    </a>
                  </div>
                </>
              ) : (
                <>
                  <p class="card-text">{t("invite.none", { name: u.name })}</p>
                  <form method="post" action={`/admin/users/${u.id}`}>
                    <input type="hidden" name="action" value="invite" />
                    <button class="btn filled" type="submit" id="invite-make">
                      <Icon d={icons.link} size={18} />
                      {t("invite.make")}
                    </button>
                  </form>
                </>
              )}
            </FormCard>
          </>
        )}

        <SectionHeader>{t("admin.account")}</SectionHeader>
        <FormCard>
          <form method="post" action={`/admin/users/${u.id}`} class="field-row" autocomplete="off" data-changed={u.name}>
            <input type="hidden" name="action" value="name" />
            <label class="field round grow">
              <span>{t("admin.name")}</span>
              <input name="name" value={typed?.field === "name" ? typed.value : u.name} required maxlength={60} />
            </label>
            <button class="btn tonal" type="submit">
              {t("save")}
            </button>
          </form>
          <form method="post" action={`/admin/users/${u.id}`} class="field-row" autocomplete="off" data-changed={u.email ?? ""}>
            <input type="hidden" name="action" value="email" />
            <label class="field round grow">
              <span>{t("login.email")}</span>
              <input type="email" name="email" value={typed?.field === "email" ? typed.value : (u.email ?? "")} />
            </label>
            <button class="btn tonal" type="submit">
              {t("save")}
            </button>
          </form>
          <form method="post" action={`/admin/users/${u.id}`} class="field-row" autocomplete="off" data-changed={u.alias ?? ""}>
            <input type="hidden" name="action" value="alias" />
            <label class="field round grow">
              <span>{t("alias")}</span>
              <input name="alias" value={typed?.field === "alias" ? typed.value : (u.alias ?? "")} maxlength={32} autocapitalize="none" spellcheck={false} />
            </label>
            <button class="btn tonal" type="submit">
              {t("save")}
            </button>
          </form>
        </FormCard>
        {!self && (
          <div class="list switch-list">
            <form method="post" action={`/admin/users/${u.id}`} id="admin-on">
              <input type="hidden" name="action" value="admin" />
            </form>
            <form method="post" action={`/admin/users/${u.id}`} id="enable">
              <input type="hidden" name="action" value="enable" />
            </form>
            <Row
              lead={<IconBadge icon={icons.adminPanelSettings} tone="primary" />}
              title={t("admin.makeadmin")}
              sub={t("admin.makeadmin.help")}
              end={u.admin ? <Switch on href={openHref(here, "demote")} label={t("admin.makeadmin")} /> : <Switch on={false} form="admin-on" label={t("admin.makeadmin")} />}
              id="toggle-admin"
            />
            <Row
              lead={<IconBadge icon={icons.block} tone="neg" />}
              title={t("admin.disabled")}
              sub={t("admin.disabled.help")}
              end={u.disabled ? <Switch on form="enable" label={t("admin.disabled")} /> : <Switch on={false} href={openHref(here, "disable")} label={t("admin.disabled")} />}
              id="toggle-disabled"
            />
          </div>
        )}

        <SectionHeader>{t("admin.user.groups")}</SectionHeader>
        <FormCard class="groups-card">
          {mine.length === 0 && <p class="card-text">{t("admin.user.nogroups")}</p>}
          {mine.length > 0 && (
            <div class="chips">
              {mine.map((g) => (
                <form method="post" action={`/admin/groups/${g.id}`} class="chip-form">
                  <input type="hidden" name="action" value="remove" />
                  <input type="hidden" name="user" value={u.id} />
                  <input type="hidden" name="back" value="user" />
                  <button class="chip input selected" type="submit" title={t("admin.group.remove", { name: u.name, group: g.name })}>
                    <Avatar name={g.name} id={g.id} letters={2} size={24} />
                    <span>{g.name}</span>
                    <Icon d={icons.close} size={18} />
                  </button>
                </form>
              ))}
            </div>
          )}
          {others.length > 0 && (
            <>
              <h3 class="card-subtitle">{t("admin.user.addgroup")}</h3>
              <div class="chips">
                {others.map((g) => (
                  <form method="post" action="/admin/groups/join" class="chip-form">
                    <input type="hidden" name="user" value={u.id} />
                    <input type="hidden" name="group" value={g.id} />
                    <button class="chip assist" type="submit">
                      <Icon d={icons.add} size={18} />
                      <span>{g.name}</span>
                    </button>
                  </form>
                ))}
              </div>
            </>
          )}
        </FormCard>

        <SectionHeader>{t("admin.links")}</SectionHeader>
        <FormCard class="links-card">
          {u.disabled ? (
            <p class="card-text">{t("admin.links.disabled")}</p>
          ) : (
            <>
              <p class="card-text">{t("admin.links.help")}</p>
              <div class="button-row">
                {/* Someone invited has their invite above; a pairing link is for one more device. */}
                {!invited && (
                  <form method="post" action={`/admin/users/${u.id}`}>
                    <input type="hidden" name="action" value="invite" />
                    <button class="btn filled" type="submit">
                      <Icon d={icons.link} size={18} />
                      {t("admin.invite")}
                    </button>
                  </form>
                )}
                <form method="post" action={`/admin/users/${u.id}`}>
                  <input type="hidden" name="action" value="reset" />
                  <button class="btn tonal" type="submit" disabled={!u.email && !u.alias}>
                    <Icon d={icons.key} size={18} />
                    {t("admin.reset")}
                  </button>
                </form>
              </div>
              {!u.email && !u.alias && <p class="card-help">{t("admin.reset.needsemail")}</p>}
            </>
          )}
        </FormCard>

        <SectionHeader>{t("admin.user.devices")}</SectionHeader>
        {devices.length === 0 ? (
          <Empty icon={icons.smartphone} text={t("admin.nodevices")} />
        ) : (
          <div class="list">
            {devices.map((d) => (
              <Row
                lead={<IconBadge icon={icons.smartphone} />}
                title={d.name}
                sub={t("me.device.lastused", { time: mediumDateTime(d.last_seen_at ?? d.created_at, c.get("locale")) })}
                end={
                  <a class="btn text danger device-btn" href={openHref(here, "revoke", { d: d.id })} data-device={d.id}>
                    {t("me.device.revokeshort")}
                  </a>
                }
                wrap
              />
            ))}
          </div>
        )}
        <div class="page-end"></div>

        {dialog === "disable" && !self && !u.disabled && (
          <ConfirmDialog
            t={t}
            close={close}
            icon={icons.block}
            destructive
            title={t("admin.disable.title", { name: u.name })}
            text={t("admin.disable.text")}
            confirm={t("admin.disable")}
            {...act("disable")}
          />
        )}
        {dialog === "demote" && !self && u.admin && (
          <ConfirmDialog
            t={t}
            close={close}
            icon={icons.adminPanelSettings}
            title={t("admin.demote.title", { name: u.name })}
            text={t("admin.demote.text")}
            confirm={t("admin.unadmin")}
            {...act("unadmin")}
          />
        )}
        {revoking && (
          <ConfirmDialog
            t={t}
            close={close}
            icon={icons.smartphone}
            destructive
            title={t("me.revoke.title", { name: revoking.name })}
            text={t("admin.revoke.text")}
            confirm={t("me.device.revokeshort")}
            action={`/admin/devices/${revoking.id}/revoke`}
            fields={{ user: u.id }}
          />
        )}
        {dialog === "invite" && inviteUrl && (
          <LinkDialog
            t={t}
            close={close}
            title={t("invite.for", { name: u.name })}
            explain={t("invite.help", { name: u.name })}
            url={inviteUrl}
            qr={await qrSvg(inviteUrl)}
            send={openHref(here, "send")}
          />
        )}
        {dialog === "send" && inviteUrl && <SendDialog t={t} close={close} here={here} name={u.name} admin={me.name} url={inviteUrl} lang={lang} />}
        {dialog === "cancel" && pending && (
          <ConfirmDialog
            t={t}
            close={close}
            icon={icons.linkOff}
            destructive
            title={t("invite.cancel.title", { name: u.name })}
            text={t("invite.cancel.text")}
            confirm={t("invite.cancel")}
            cancel={t("invite.cancel.keep")}
            {...act("cancel")}
          />
        )}
        <MadeLink c={c} t={t} close={close} />
      </Page>,
    );
  }

  admin.post("/users/:id", async (c) => {
    const store = c.get("store");
    const t = tr(c);
    const me = c.get("user");
    const u = store.user(c.req.param("id"));
    if (!u) return back(c, "/admin");
    const f = await c.req.formData();
    const self = u.id === me.id;
    const pub = c.get("config").publicUrl;
    const to = userUrl(u.id);
    const link = (url: string, reset: boolean) =>
      c.redirect(`${to}?${reset ? "kind=reset&" : ""}link=${encodeURIComponent(url)}&for=${encodeURIComponent(u.name)}`, 303);
    try {
      switch (String(f.get("action") ?? "")) {
        case "name": {
          const n = String(f.get("name") ?? "").trim();
          if (n.length < 1 || n.length > 60) return refused(c, userPage(c, { field: "name", value: String(f.get("name") ?? ""), err: t("me.name.invalid") }));
          store.updateUser(u.id, { name: n });
          return back(c, to, { ok: t("me.saved") });
        }
        case "email": {
          const email = String(f.get("email") ?? "").trim() || null;
          const refuse = (err: string) => refused(c, userPage(c, { field: "email", value: String(f.get("email") ?? ""), err }));
          if (email && !EMAIL.test(email)) return refuse(t("admin.email.invalid"));
          const other = email ? store.userByEmail(email) : null;
          if (other && other.id !== u.id) return refuse(t("admin.email.taken"));
          // Someone with a password signs in with an email or an alias; keep at least one.
          if (!email && !u.alias && u.has_password) return refuse(t("admin.signin.keep"));
          store.setEmail(u.id, email);
          return back(c, to, { ok: t("me.saved") });
        }
        case "alias": {
          const typed = String(f.get("alias") ?? "");
          if (!typed.trim() && !u.email && u.has_password) return refused(c, userPage(c, { field: "alias", value: typed, err: t("admin.signin.keep") }));
          try {
            store.setAlias(u.id, typed.trim() || null);
          } catch (e) {
            const err = e instanceof DomainError && e.code === "alias_taken" ? t("alias.taken") : t("alias.invalid");
            return refused(c, userPage(c, { field: "alias", value: typed, err }));
          }
          return back(c, to, { ok: t("me.saved") });
        }
        case "invite": {
          if (u.disabled) break;
          const token = store.createInvite(u.id, "pair", me.id);
          // An invite has a place on their page; a device link is shown once.
          return u.has_password ? link(pairingUrl(pub, token), false) : c.redirect(`${to}?dialog=invite`, 303);
        }
        case "cancel":
          if (store.cancelInvite(u.id)) return back(c, to, { ok: t("invite.cancelled") });
          break;
        case "reset":
          if (u.disabled || (!u.email && !u.alias)) break;
          return link(resetUrl(pub, store.createInvite(u.id, "reset")), true);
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
      return back(c, to, { err: errMsg(e, tr(c)) });
    }
    return back(c, to);
  });

  admin.post("/devices/:id/revoke", async (c) => {
    const f = await c.req.formData().catch(() => new FormData());
    c.get("store").revokeDevice(c.req.param("id"));
    const user = String(f.get("user") ?? "");
    return back(c, user ? userUrl(user) : "/admin");
  });

  // From an account's page: put them in one more group.
  admin.post("/groups/join", async (c) => {
    const store = c.get("store");
    const f = await c.req.formData();
    const g = store.group(String(f.get("group") ?? ""));
    const u = store.user(String(f.get("user") ?? ""));
    if (g && u) store.addToGroup(g.id, u.id);
    return back(c, u ? userUrl(u.id) : "/admin");
  });

  // ---- one group ---------------------------------------------------------------------------------
  admin.get("/g/:id", (c) => groupPage(c));

  /** One group's page; `typed` is a refused name, shown with what was typed and why. */
  function groupPage(c: WebCtx, typed?: { name: string; err: string }) {
    const t = tr(c);
    const store = c.get("store");
    const g = store.group(c.req.param("id") ?? "");
    const here = c.req.method === "GET" ? c.req.url : groupUrl(g?.id ?? "");
    const close = closeHref(here);
    if (!g)
      return c.html(
        <Page {...base(c)} title={t("admin.groups")} nav="admin" back="/admin">
          <Empty icon={icons.groups} text={t("admin.group.missing")} />
        </Page>,
        404,
      );
    // In the People list's order, invited first, as the app lists them.
    const outside = store.usersByStatus().filter((x) => !x.disabled && !g.users.some((m) => m.id === x.id));
    return c.html(
      <Page {...base(c)} title={g.name} nav="admin" back="/admin">
        <Flash c={c} err={typed?.err} />
        <HeroCard tone="secondary" deco="clover8leaf" class="person-hero group-hero">
          <span class="hero-person">
            <Avatar name={g.name} id={g.id} letters={2} size={72} tone="strong-secondary" />
            <span class="hero-person-text">
              <span class="hero-name">{g.name}</span>
              <span class="hero-email">{membersText(t, g.users.length)}</span>
            </span>
          </span>
          {g.users.length > 0 && <AvatarStack people={g.users} size={36} max={6} ring="secondary" />}
        </HeroCard>

        <SectionHeader>{t("admin.group.name")}</SectionHeader>
        <FormCard>
          <form method="post" action={`/admin/groups/${g.id}`} class="field-row" autocomplete="off" data-changed={g.name}>
            <input type="hidden" name="action" value="rename" />
            <label class="field round grow">
              <span>{t("admin.group.name")}</span>
              <input name="name" value={typed?.name ?? g.name} required maxlength={60} />
            </label>
            <button class="btn tonal" type="submit">
              {t("save")}
            </button>
          </form>
        </FormCard>

        <SectionHeader>{t("admin.group.people")}</SectionHeader>
        {g.users.length === 0 ? (
          <Empty icon={icons.groups} title={t("admin.group.empty.title")} text={t("admin.group.empty")} />
        ) : (
          <div class="list group-people">
            {g.users.map((m) => (
              <Row
                id={`member-${m.id}`}
                class="one-line"
                lead={<Avatar name={m.name} id={m.id} size={44} />}
                title={m.name}
                end={
                  <form method="post" action={`/admin/groups/${g.id}`}>
                    <input type="hidden" name="action" value="remove" />
                    <input type="hidden" name="user" value={m.id} />
                    <button class="icon-btn" type="submit" aria-label={t("admin.group.takeout", { name: m.name })} title={t("admin.group.takeout", { name: m.name })}>
                      <Icon d={icons.personRemove} />
                    </button>
                  </form>
                }
              />
            ))}
          </div>
        )}
        {outside.length > 0 && (
          <>
            <SectionHeader>{t("admin.group.addpeople")}</SectionHeader>
            <div class="list group-outside">
              {outside.map((x) => (
                <form method="post" action={`/admin/groups/${g.id}`} class="row-form">
                  <input type="hidden" name="action" value="add" />
                  <input type="hidden" name="user" value={x.id} />
                  <button class="list-item one-line outside-row" type="submit" id={`add-${x.id}`}>
                    <Avatar name={x.name} id={x.id} size={44} tone="zero" />
                    <span class="li-main">
                      <span class="li-title">{x.name}</span>
                    </span>
                    <IconBadge icon={icons.personAdd} shape="cookie6Sided" tone="primary" size={40} />
                  </button>
                </form>
              ))}
            </div>
          </>
        )}
        <div class="group-delete">
          <a class="btn outlined danger" href={openHref(here, "delete")}>
            <Icon d={icons.delete} size={18} />
            {t("admin.group.delete")}
          </a>
        </div>

        {c.req.query("dialog") === "delete" && (
          <ConfirmDialog
            t={t}
            close={close}
            icon={icons.delete}
            destructive
            title={t("admin.group.delete.title", { name: g.name })}
            text={t("admin.group.delete.text")}
            confirm={t("admin.group.delete")}
            action={`/admin/groups/${g.id}`}
            fields={{ action: "delete" }}
          />
        )}
      </Page>,
    );
  }

  admin.post("/groups/:id", async (c) => {
    const store = c.get("store");
    const t = tr(c);
    const g = store.group(c.req.param("id"));
    if (!g) return back(c, "/admin#groups");
    const f = await c.req.formData();
    const user = String(f.get("user") ?? "");
    const to = f.get("back") === "user" && user ? userUrl(user) : groupUrl(g.id);
    switch (String(f.get("action") ?? "")) {
      case "rename": {
        const name = String(f.get("name") ?? "").trim();
        if (name.length < 1 || name.length > 60) return refused(c, groupPage(c, { name: String(f.get("name") ?? ""), err: t("admin.group.invalid") }));
        store.renameGroup(g.id, name);
        return back(c, to, { ok: t("me.saved") });
      }
      case "delete":
        store.deleteGroup(g.id);
        return back(c, "/admin#groups", { ok: t("admin.group.deleted", { name: g.name }) });
      case "add": {
        const u = store.user(user);
        if (u) store.addToGroup(g.id, u.id);
        break;
      }
      case "remove":
        store.removeFromGroup(g.id, user);
        break;
    }
    return back(c, to);
  });

  return admin;
}
