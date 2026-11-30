/** @jsxImportSource hono/jsx */
// The profile page, a copy of the app's ProfileScreen: you at the top, then your name, IBAN,
// email, username and password as rows that open a dialog each, your colour, language, notifications,
// devices and the server. Every value comes from the account as the server has it.

import { prettyIban } from "../http";
import type { T } from "../i18n";
import { ConfirmDialog, closeHref, Dialog, DialogActions, LinkDialog, openHref, TextInputDialog } from "./dialogs";
import { Avatar, HeroCard, HeroChip, Icon, icons, mediumDateTime, Page, SectionHeader } from "./layout";
import { ActionRow, IconBadge, Row } from "./parts";
import { ACCENTS, base, Flash, qrSvg, tr, type WebCtx } from "./routes";
import type { ShapeName } from "./shapes";

/** A refused change from a profile dialog: the dialog again, with what was typed and why. */
export interface ProfileTyped {
  dialog: "name" | "iban" | "alias" | "password" | "colour" | "device";
  value?: string;
  err: string;
  /** The device a refused rename was for. */
  device?: string;
}

export async function profilePage(c: WebCtx, typed?: ProfileTyped) {
  const t = tr(c);
  const locale = c.get("locale");
  const store = c.get("store");
  const u = c.get("user");
  const device = c.get("device");
  const devices = store.devices(u.id);
  const colour = store.colour(u.id);
  const accent = colour.mode === "seed" ? colour.accent : null;
  const system = colour.mode === "system" ? colour : null;
  // With phone colours on, no preset swatch here is the current one.
  const preset = system ? null : ACCENTS.find((a) => a.hex === (accent ?? ACCENTS[0].hex));
  // The phone colours the account keeps, in use or not: either side can switch back to them.
  const phone = store.phoneColours(u.id);
  const phoneName = phone?.device ? (store.deviceName(phone.device) ?? "?") : "?";
  const publicUrl = c.get("config").publicUrl;
  const host = publicUrl.replace(/^\w+:\/\//, "").replace(/\/$/, "");
  // A refused dialog comes back from its POST address; links on the page start from /me.
  const here = c.req.method === "GET" ? c.req.url : "/me";
  const dialog = typed?.dialog ?? c.req.query("dialog") ?? "";
  const close = closeHref(here, ["d", "link"]);
  const link = c.req.query("link");
  const languages: { value: string; label: string; icon: string; shape: ShapeName }[] = [
    { value: "", label: t("me.language.browser"), icon: icons.phoneAndroid, shape: "cookie4Sided" },
    { value: "en", label: "English", icon: icons.translate, shape: "cookie6Sided" },
    { value: "nl", label: "Nederlands", icon: icons.translate, shape: "cookie9Sided" },
  ];
  const revoking = dialog === "revoke" ? devices.find((d) => d.id === c.req.query("d") && d.id !== device.id) : undefined;
  const renaming = dialog === "device" ? devices.find((d) => d.id === (typed?.device ?? c.req.query("d"))) : undefined;
  const thisDevice = devices.find((d) => d.id === device.id);
  // What a password manager files the password under: the email, or else the username.
  const signInName = u.email ?? u.alias;

  return c.html(
    <Page {...base(c)} title={t("me.profile")} nav="me" back="/">
      {!typed && <Flash c={c} />}
      <HeroCard tone="primary" class="profile-hero" deco="cookie12sided">
        <span class="hero-person">
          <Avatar name={u.name} size={80} tone="strong-primary" />
          <span class="hero-person-text">
            <span class="hero-name">{u.name}</span>
            {u.email && <span class="hero-email">{u.email}</span>}
          </span>
        </span>
        <span class="hero-chips">
          <HeroChip icon={icons.dns}>{host}</HeroChip>
          {u.admin && <HeroChip icon={icons.adminPanelSettings}>{t("admin.admin")}</HeroChip>}
        </span>
      </HeroCard>

      <SectionHeader>{t("me.you")}</SectionHeader>
      <div class="list settings-list">
        <Row lead={<IconBadge icon={icons.badge} />} title={t("me.yourname")} sub={u.name} href={openHref(here, "name")} id="row-name" />
        <Row lead={<IconBadge icon={icons.accountBalance} />} title={t("me.iban")} sub={u.iban ? prettyIban(u.iban) : t("me.iban.hint")} href={openHref(here, "iban")} id="row-iban" />
        {u.email && <Row lead={<IconBadge icon={icons.mail} />} title={t("login.email")} sub={u.email} id="row-email" />}
        <Row lead={<IconBadge icon={icons.alternateEmail} />} title={t("alias")} sub={u.alias ?? t("alias.none")} href={openHref(here, "alias")} id="row-alias" />
        <Row
          lead={<IconBadge icon={icons.key} />}
          title={t(u.has_password ? "me.password.change" : "me.password.set")}
          sub={t(!signInName ? "me.signin.noemail" : u.has_password ? "me.password.changeexplain" : "me.password.setexplain")}
          href={signInName ? openHref(here, "password") : undefined}
          id="row-password"
        />
      </div>

      <SectionHeader id="colour">{t("me.colour")}</SectionHeader>
      <form method="post" action="/me/accent" class="card colour-card accent-form" hx-boost="false" autocomplete="off">
        <p class="colour-help">{t("me.colour.help")}</p>
        <div class="swatches" role="radiogroup" aria-label={t("me.colour")}>
          <label
            class={`swatch system sh-cookie9sided${phone ? "" : " none"}`}
            title={t("me.colour.phone")}
            style={phone ? `--sw:${phone.primary};color:${light(phone.primary.slice(1)) ? "#000" : "#fff"}` : undefined}
          >
            <input type="radio" name="accent" value="system" checked={!!system} disabled={!phone} aria-label={t("me.colour.phone")} />
            <Icon d={system ? icons.check : icons.wallpaper} />
          </label>
          {ACCENTS.map((a, i) => (
            <label class={`swatch sw-${a.hex} sh-cookie9sided`} title={t(a.label)}>
              <input type="radio" name="accent" value={i === 0 ? "" : a.hex} checked={preset?.hex === a.hex} aria-label={t(a.label)} />
              <Icon d={icons.check} />
            </label>
          ))}
          <a
            class={!system && !preset ? "swatch custom chosen sh-cookie9sided" : "swatch custom sh-cookie9sided"}
            href={openHref(here, "colour")}
            title={t("me.colour.custom")}
            aria-label={t("me.colour.custom")}
            style={!system && !preset && accent ? `--sw:#${accent};color:${light(accent) ? "#000" : "#fff"}` : undefined}
          >
            <Icon d={!system && !preset ? icons.check : icons.palette} />
          </a>
        </div>
        <p class="colour-note" id="system-colours">
          {phone ? t("me.colour.phone.from", { device: phoneName }) : t("me.colour.phone.none")}
        </p>
        <button class="btn filled accent-save" type="submit">
          {t("me.colour.save")}
        </button>
        {(accent || system) && (
          <button class="btn outlined colour-reset" type="submit" name="reset" value="1">
            <Icon d={icons.restartAlt} size={18} />
            {t("me.colour.reset")}
          </button>
        )}
      </form>

      <SectionHeader>{t("me.language")}</SectionHeader>
      <form method="post" action="/me/language" hx-boost="false" class="list language-list" role="radiogroup" aria-label={t("me.language")}>
        {languages.map((l) => {
          const on = (u.locale ?? "") === l.value;
          return (
            <button class="list-item one-line radio-row" type="submit" name="locale" value={l.value} role="radio" aria-checked={on ? "true" : "false"}>
              <IconBadge icon={l.icon} shape={l.shape} />
              <span class="li-main">
                <span class="li-title">{l.label}</span>
              </span>
              <span class="radio" aria-hidden="true"></span>
            </button>
          );
        })}
      </form>

      <SectionHeader>{t("me.push")}</SectionHeader>
      <div
        class="list"
        id="push-card"
        data-on={t("me.push.turnon")}
        data-off={t("me.push.turnoff")}
        data-help={t("me.notifications.off")}
        data-unsupported={t("me.push.unsupported")}
        data-blocked={t("me.push.blocked")}
        data-enabled={t("me.notifications.on")}
        data-failed={t("error.title")}
      >
        <Row
          class="push-row"
          lead={
            <span class="push-badge">
              <span class="push-on">
                <IconBadge icon={icons.notifications} shape="sunny" tone="tertiary" />
              </span>
              <span class="push-off">
                <IconBadge icon={icons.notificationsOff} shape="sunny" tone="zero" />
              </span>
            </span>
          }
          title={t("me.push.item")}
          sub={<span id="push-status">{t("me.notifications.off")}</span>}
          end={
            <button class="btn tonal" type="button" id="push-toggle" hidden>
              {t("me.push.turnon")}
            </button>
          }
        />
      </div>

      <SectionHeader>{t("me.devices")}</SectionHeader>
      <div class="list devices-list">
        {devices.map((d) => {
          const mine = d.id === device.id;
          return (
            <Row
              lead={<IconBadge icon={icons.smartphone} tone={mine ? "primary" : "secondary"} />}
              title={mine ? t("me.device.thisname", { name: d.name }) : d.name}
              sub={t("me.device.lastused", { time: mediumDateTime(d.last_seen_at ?? d.created_at, locale) })}
              end={
                <a class="btn text danger device-btn" href={mine ? openHref(here, "signout") : openHref(here, "revoke", { d: d.id })} data-device={d.id}>
                  {mine ? t("me.logout.short") : t("me.device.revokeshort")}
                </a>
              }
              link={{ href: openHref(here, "device", { d: d.id }), label: t("me.device.rename") }}
              wrap
            />
          );
        })}
      </div>
      <form method="post" action="/me/invite" id="pair-form"></form>
      <ActionRow icon={icons.qrCode2} title={t("me.pair.button")} form="pair-form" id="pair" />

      <SectionHeader>{t("me.help")}</SectionHeader>
      <div class="list">
        <Row lead={<IconBadge icon={icons.helpOutline} />} title={t("tour.replay")} sub={t("tour.replay.help")} href="/tour?from=me" id="row-tour" />
      </div>

      <SectionHeader>{t("me.server")}</SectionHeader>
      <div class="list">
        <Row lead={<IconBadge icon={icons.dns} />} title={host} sub={<span class="server-url">{publicUrl}</span>} />
      </div>
      <div class="page-end"></div>

      {dialog === "name" && (
        <TextInputDialog
          t={t}
          close={close}
          icon={icons.badge}
          title={t("me.yourname")}
          label={t("me.yourname")}
          name="name"
          value={typed?.value ?? u.name}
          error={typed?.err}
          action="/me"
        />
      )}
      {dialog === "iban" && (
        <TextInputDialog
          t={t}
          close={close}
          icon={icons.accountBalance}
          title={t("me.iban")}
          label={t("me.iban")}
          name="iban"
          value={typed?.value ?? (u.iban ? prettyIban(u.iban) : "")}
          maxlength={42}
          supporting={t("me.iban.hint")}
          error={typed?.err}
          allowBlank
          action="/me"
        />
      )}
      {dialog === "alias" && (
        <TextInputDialog
          t={t}
          close={close}
          icon={icons.alternateEmail}
          title={t("alias")}
          label={t("alias")}
          name="alias"
          value={typed?.value ?? u.alias ?? ""}
          maxlength={32}
          supporting={t("alias.rule")}
          error={typed?.err}
          allowBlank
          verbatim
          action="/me"
        />
      )}
      {dialog === "password" && signInName && <PasswordDialog t={t} close={close} hasPassword={u.has_password} username={signInName} err={typed?.err} />}
      {dialog === "colour" && <ColourDialog t={t} close={close} hex={typed?.value ?? accent ?? ACCENTS[0].hex} err={typed?.err} />}
      {dialog === "signout" && thisDevice && (
        <ConfirmDialog
          t={t}
          close={close}
          icon={icons.logout}
          destructive
          title={t("me.signout.title", { name: thisDevice.name })}
          text={t("me.signout.text")}
          confirm={t("me.logout.short")}
          action="/logout"
          boost={false}
        />
      )}
      {renaming && (
        <TextInputDialog
          t={t}
          close={close}
          icon={icons.smartphone}
          title={t("me.device.rename")}
          label={t("me.device.name")}
          name="name"
          value={typed?.value ?? renaming.name}
          maxlength={80}
          error={typed?.err}
          action={`/me/devices/${renaming.id}/rename`}
        />
      )}
      {revoking && (
        <ConfirmDialog
          t={t}
          close={close}
          icon={icons.smartphone}
          destructive
          title={t("me.revoke.title", { name: revoking.name })}
          text={t("me.revoke.text")}
          confirm={t("me.device.revokeshort")}
          action={`/me/devices/${revoking.id}/revoke`}
        />
      )}
      {link && <LinkDialog t={t} close={close} title={t("me.pair.button")} explain={t("me.pair.explain")} url={link} qr={await qrSvg(link)} />}
    </Page>,
  );
}

/** Set a password, or change it with the current one (the app's PasswordDialog). */
function PasswordDialog({ t, close, hasPassword, username, err }: { t: T; close: string; hasPassword: boolean; username: string; err?: string }) {
  return (
    <Dialog t={t} close={close} icon={icons.key} title={t(hasPassword ? "me.password.change" : "me.password.set")}>
      <form method="post" action="/me/password" id="dialog-form" class="dialog-fields" hx-boost="false">
        <p class="dialog-text">{t(hasPassword ? "me.password.changeexplain" : "me.password.setexplain")}</p>
        <input type="hidden" name="username" value={username} autocomplete="username" />
        {hasPassword && (
          <label class="field">
            <span>{t("me.password.current")}</span>
            <input type="password" name="current" autocomplete="current-password" required />
          </label>
        )}
        <label class={err ? "field invalid" : "field"}>
          <span>{t("me.password.newshort")}</span>
          <input type="password" name="new" minlength={8} autocomplete="new-password" required />
          <small class="supporting">{err ?? t("me.password.rule")}</small>
        </label>
      </form>
      <DialogActions t={t} close={close} confirm={t("save")} form="dialog-form" />
    </Dialog>
  );
}

/**
 * Any colour (the app's CustomColourDialog): the colour on a 72 px cookie where a dialog's icon
 * goes, hue, saturation and brightness sliders, and the six hex digits. The sliders and the field
 * follow each other (app.js); the field is what the form sends.
 */
function ColourDialog({ t, close, hex, err }: { t: T; close: string; hex: string; err?: string }) {
  const [h, s, v] = hsv(hex);
  const slider = (key: "h" | "s" | "v", label: string, value: number, max: number) => (
    <label class="slider">
      <span>{label}</span>
      <input type="range" min="0" max={String(max)} value={String(value)} data-hsv={key} style={`--p:${(value / max).toFixed(4)}`} />
    </label>
  );
  return (
    <Dialog t={t} close={close} title={t("me.colour.custom")} class="colour-dialog" lead={<span class="colour-preview sh-cookie9sided" style={`--pick:#${hex}`} aria-hidden="true"></span>}>
      <form method="post" action="/me/accent" id="dialog-form" class="colour-pick" hx-boost="false" autocomplete="off">
        <input type="hidden" name="accent" value="custom" />
        {slider("h", t("me.colour.hue"), h, 359)}
        {slider("s", t("me.colour.saturation"), s, 100)}
        {slider("v", t("me.colour.brightness"), v, 100)}
        <label class={err ? "field round hex-field invalid" : "field round hex-field"}>
          <span>{t("me.colour.hex")}</span>
          <input name="custom" value={hex} maxlength={7} pattern="#?[0-9a-fA-F]{6}" required spellcheck={false} autocomplete="off" />
          <span class="prefix" aria-hidden="true">
            #
          </span>
          {err && <small class="supporting">{err}</small>}
        </label>
      </form>
      <DialogActions t={t} close={close} confirm={t("me.colour.save")} form="dialog-form" />
    </Dialog>
  );
}

/** Whether "rrggbb" is light enough to take a black check, as the app's swatch decides (luminance > 0.5). */
function light(hex: string): boolean {
  const lin = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4) > 0.5;
}

/** "rrggbb" as hue 0-359, saturation and value 0-100, for the sliders' starting places. */
function hsv(hex: string): [number, number, number] {
  const n = parseInt(hex, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((h * 60 + 360) % 360), Math.round(max ? (d / max) * 100 : 0), Math.round(max * 100)];
}

