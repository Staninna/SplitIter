// The JSON API under /api, used by the Android app and by the website's scripts.

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { writeFileSync } from "node:fs";
import { audience, DomainError, isActiveMember } from "./domain";
import { isDate, today } from "./dates";
import { isCurrency } from "./money";
import {
  clientIp,
  deviceName,
  type Env,
  errorJson,
  normIban,
  rateLimited,
  requireApiAdmin,
  requireApiUser,
  subscribe,
} from "./http";
import {
  entryHistory,
  exportCsv,
  exportJson,
  ledgerJson,
  ledgerName,
  ledgerSummary,
  memberName,
  noticeText,
  people,
  peopleTotals,
  stats,
  waitsOn,
} from "./present";
import { rateFor } from "./rates";
import { statusOf, type Store, type User } from "./store";
import { translator } from "./i18n";
import { checkRoles, money, normAccent, palette, SEED } from "./theme";

const tr = (c: { get: (k: "locale") => any }) => translator(c.get("locale"));

export const pairingUrl = (publicUrl: string, token: string) => `${publicUrl.replace(/\/$/, "")}/invite/${token}`;
export const resetUrl = (publicUrl: string, token: string) => `${publicUrl.replace(/\/$/, "")}/reset/${token}`;

/**
 * The account's colour for a client to render as-is: `light` and `dark` hold every role, money
 * colours included, for a seed and for phone colours; both are null for the default theme.
 * `device` says which device sent the phone colours in use, and `current` whether that is the
 * caller. `seed` is the seed the account keeps whatever shows, and `phone` the device whose phone
 * colours it keeps, with their light primary for a swatch, also while a seed shows, so a client
 * can offer them; null when no phone sent any.
 */
export function colourJson(store: Store, userId: string, deviceId: string | null) {
  const c = store.colour(userId);
  const stored = store.phoneColours(userId);
  const source = (id: string | null) => (id ? { id, name: store.deviceName(id) ?? "?", current: id === deviceId } : null);
  const phone = stored ? { ...(source(stored.device) ?? { id: "", name: "?", current: false }), primary: stored.primary } : null;
  const keep = { seed: store.seed(userId), phone };
  if (c.mode === "default") return { mode: c.mode, accent: null, light: null, dark: null, device: null, ...keep };
  if (c.mode === "seed")
    return { mode: c.mode, accent: c.accent, light: palette("#" + c.accent, false), dark: palette("#" + c.accent, true), device: null, ...keep };
  return {
    mode: c.mode,
    accent: null,
    light: { ...c.light, ...money(false) },
    dark: { ...c.dark, ...money(true) },
    device: source(c.device),
    ...keep,
  };
}

const groupName = (v: unknown) => {
  const n = String(v ?? "").trim();
  return n.length >= 1 && n.length <= 60 ? n : null;
};

export const meJson = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  alias: u.alias,
  has_password: u.has_password,
  // Without a password the account must choose a sign-in name and a password first.
  setup_required: !u.has_password,
  // False until the account saw or skipped the first-run tour, on any device or the website.
  tour_seen: u.tour_seen,
  iban: u.iban,
  locale: u.locale,
  admin: u.admin,
});

/** An account's pending invite as admins see it: the same link again, and who made it when. */
function inviteJson(store: Store, publicUrl: string, userId: string) {
  const p = store.pendingInvite(userId);
  if (!p) return null;
  return { url: pairingUrl(publicUrl, p.token), created_at: p.created_at, invited_by: p.invited_by ? (store.user(p.invited_by)?.name ?? null) : null };
}

function ledgerFor(store: Store, id: string, user: string) {
  const state = store.ledgers.get(id);
  if (!state || !isActiveMember(state, user)) throw new DomainError("not_found", "no such ledger", 404);
  return state;
}

export function api() {
  const app = new Hono<Env>();

  // ---- pairing (no token yet) -----------------------------------------------------------------
  app.post("/pair", async (c) => {
    if (rateLimited("pair:" + clientIp(c), 20)) return c.json({ error: "rate_limited", message: "too many tries, wait a bit" }, 429);
    const body = await c.req.json().catch(() => ({}));
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const name = typeof body.device_name === "string" && body.device_name.trim() ? body.device_name.trim() : deviceName(c.req.header("user-agent"));
    const r = token ? c.get("store").redeemInvite(token, name) : null;
    if (!r) return c.json({ error: "invalid_invite", message: "this sign-in link was used already or has expired" }, 400);
    return c.json({ token: r.token, user: meJson(r.user) });
  });

  app.post("/login", async (c) => {
    const ip = clientIp(c);
    const body = await c.req.json().catch(() => ({}));
    // `login` is an email or an alias. Apps up to 0.4 send `email`, which may hold either too.
    const raw = typeof body.login === "string" ? body.login : typeof body.email === "string" ? body.email : "";
    const login = raw.trim().toLowerCase();
    if (rateLimited("login:" + ip, 10) || rateLimited("login:" + login, 10))
      return c.json({ error: "rate_limited", message: "too many tries, wait 15 minutes" }, 429);
    const password = typeof body.password === "string" ? body.password : "";
    const name = typeof body.device_name === "string" && body.device_name.trim() ? body.device_name.trim() : deviceName(c.req.header("user-agent"));
    const r = login && password ? await c.get("store").login(login, password, name) : null;
    if (!r) return c.json({ error: "invalid_login", message: "wrong email, username or password" }, 401);
    return c.json({ token: r.token, user: meJson(r.user) });
  });

  app.post("/reset", async (c) => {
    if (rateLimited("reset:" + clientIp(c), 20)) return c.json({ error: "rate_limited", message: "too many tries, wait a bit" }, 429);
    const b = await c.req.json().catch(() => ({}));
    const token = typeof b.token === "string" ? b.token.trim() : "";
    const name = typeof b.device_name === "string" && b.device_name.trim() ? b.device_name.trim() : deviceName(c.req.header("user-agent"));
    try {
      const r = token ? await c.get("store").redeemReset(token, String(b.password ?? ""), name) : null;
      if (!r) return c.json({ error: "invalid_reset", message: "this password link was used already or has expired" }, 400);
      return c.json({ token: r.token, user: meJson(r.user) });
    } catch (e) {
      return errorJson(c, e);
    }
  });

  // What a pairing link is, before it is used: whose account, which admin invited them, and whether
  // they joined already (then it is a link for one more device).
  app.get("/invite/:token", (c) => {
    if (rateLimited("invite:" + clientIp(c), 60)) return c.json({ error: "rate_limited", message: "too many tries, wait a bit" }, 429);
    const info = c.get("store").inviteInfo(c.req.param("token"));
    if (!info) return c.json({ error: "invalid_invite", message: "this sign-in link was used already or has expired" }, 404);
    return c.json({ name: info.user.name, invited_by: info.by, joined: info.user.has_password });
  });

  app.get("/healthz", (c) => c.json({ ok: true }));

  // The colour roles of an accent, for the app to theme itself without a colour library. Like
  // /theme/<hex>.css it depends only on the colour, so it caches for good.
  app.get("/theme/:hex{[0-9a-f]{6}}", (c) => {
    const seed = "#" + c.req.param("hex");
    c.header("cache-control", "public, max-age=31536000, immutable");
    return c.json({ accent: c.req.param("hex"), light: palette(seed, false), dark: palette(seed, true) });
  });

  app.use("*", requireApiUser);

  // An account without a password chooses a sign-in name and a password before anything else.
  app.post("/me/setup", async (c) => {
    const u = c.get("user");
    if (rateLimited("password:" + u.id, 10)) return c.json({ error: "rate_limited", message: "too many tries, wait a bit" }, 429);
    const b = await c.req.json().catch(() => ({}));
    const text = (v: unknown) => (v === undefined ? undefined : v === null ? null : String(v));
    try {
      const done = await c.get("store").finishSetup(u.id, { email: text(b.email), alias: text(b.alias), password: String(b.password ?? "") });
      return c.json(meJson(done));
    } catch (e) {
      return errorJson(c, e);
    }
  });

  // Signs this device out: its token stops working.
  app.post("/logout", (c) => {
    c.get("store").revokeDevice(c.get("device").id);
    return c.json({ ok: true });
  });

  app.post("/me/password", async (c) => {
    const store = c.get("store");
    const u = c.get("user");
    if (rateLimited("password:" + u.id, 10)) return c.json({ error: "rate_limited", message: "too many tries, wait a bit" }, 429);
    const b = await c.req.json().catch(() => ({}));
    if (u.has_password && !(await store.checkPassword(u.id, String(b.current ?? ""))))
      return c.json({ error: "wrong_password", message: "the current password is wrong" }, 403);
    try {
      await store.setPassword(u.id, String(b.new ?? ""));
    } catch (e) {
      return errorJson(c, e);
    }
    return c.json(meJson(store.user(u.id)!));
  });

  // ---- me ---------------------------------------------------------------------------------------
  app.get("/me", (c) => c.json(meJson(c.get("user"))));

  app.patch("/me", async (c) => {
    const store = c.get("store");
    const u = c.get("user");
    const b = await c.req.json().catch(() => ({}));
    const patch: any = {};
    if (b.name !== undefined) {
      const n = String(b.name).trim();
      if (n.length < 1 || n.length > 60) return c.json({ error: "invalid", message: "name must be 1 to 60 characters" }, 422);
      patch.name = n;
    }
    if (b.iban !== undefined) {
      if (b.iban === null || String(b.iban).trim() === "") patch.iban = null;
      else {
        const iban = normIban(String(b.iban));
        if (!iban) return c.json({ error: "invalid", message: "that IBAN is not valid" }, 422);
        patch.iban = iban;
      }
    }
    if (b.locale !== undefined) {
      if (b.locale !== null && b.locale !== "en" && b.locale !== "nl") return c.json({ error: "invalid", message: "locale must be en, nl or null" }, 422);
      patch.locale = b.locale;
    }
    if (b.alias !== undefined) {
      const alias = b.alias === null ? null : String(b.alias);
      // Keep one way to sign in with the password.
      if (!alias?.trim() && !u.email && u.alias) return c.json({ error: "name_required", message: "keep an email or a username to sign in with" }, 422);
      try {
        store.setAlias(u.id, alias);
      } catch (e) {
        return errorJson(c, e);
      }
    }
    if (b.tour_seen !== undefined) {
      if (typeof b.tour_seen !== "boolean") return c.json({ error: "invalid", message: "tour_seen must be true or false" }, 422);
      store.setTourSeen(u.id, b.tour_seen);
    }
    store.updateUser(u.id, patch);
    return c.json(meJson(store.user(u.id)!));
  });

  app.get("/me/devices", (c) => {
    const d = c.get("device");
    const store = c.get("store");
    const u = c.get("user");
    // `accent` is the account's seed now; apps from 0.2 read it here to follow the colour.
    const colour = store.colour(u.id);
    const accent = colour.mode === "seed" ? colour.accent : null;
    return c.json(store.devices(u.id).map((x) => ({ ...x, accent, current: x.id === d.id })));
  });

  // A name of the caller's own choosing for one of their devices ("Stan's Pixel").
  app.patch("/me/devices/:id", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const name = typeof b?.name === "string" ? b.name.trim() : "";
    if (name.length < 1 || name.length > 80) return c.json({ error: "invalid", message: "name must be 1 to 80 characters" }, 422);
    const store = c.get("store");
    const u = c.get("user");
    if (!store.renameDevice(c.req.param("id"), u.id, name)) return c.json({ error: "not_found", message: "no such device" }, 404);
    const d = store.devices(u.id).find((x) => x.id === c.req.param("id"))!;
    return c.json({ ...d, current: d.id === c.get("device").id });
  });

  app.delete("/me/devices/:id", (c) => {
    const ok = c.get("store").revokeDevice(c.req.param("id"), c.get("user").id);
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found", message: "no such device" }, 404);
  });

  // The account's colour, the same on the website and every device.
  app.get("/me/accent", (c) => c.json(colourJson(c.get("store"), c.get("user").id, c.get("device").id)));

  // A seed colour for the account, as POST /me/accent sets it on the website; the phone colours stay
  // stored. `{mode: "system"}` shows the stored phone colours again, without a phone at hand.
  app.put("/me/accent", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const store = c.get("store");
    if (b?.mode === "system") {
      if (!store.selectSystemColours(c.get("user").id))
        return c.json({ error: "no_phone_colours", message: tr(c)("me.colour.phone.none") }, 409);
      return c.json(colourJson(store, c.get("user").id, c.get("device").id));
    }
    let accent: string | null = null;
    if (b?.accent !== null && b?.accent !== undefined && b?.accent !== "") {
      accent = normAccent(String(b.accent));
      if (!accent) return c.json({ error: "invalid", message: "accent must be six hex digits or null" }, 422);
    }
    // The default seed is the default theme, saved as no accent.
    if (accent === SEED.slice(1).toLowerCase()) accent = null;
    store.setSeed(c.get("user").id, accent);
    return c.json(colourJson(store, c.get("user").id, c.get("device").id));
  });

  // Phone colours: the light and dark role maps this phone read from its wallpaper. `select: false`
  // only stores them (the app sends them whenever they change), and shows them only when the
  // account has no colour of its own yet. Apps from 0.4 leave `select` out: they send them to use them.
  app.put("/me/accent/system", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const light = checkRoles(b?.light);
    const dark = checkRoles(b?.dark);
    if (!light || !dark)
      return c.json({ error: "invalid", message: "light and dark must each hold every colour role as #rrggbb, and nothing else" }, 422);
    const store = c.get("store");
    store.setSystemColours(c.get("user").id, light, dark, c.get("device").id, b?.select === false ? "auto" : true);
    return c.json(colourJson(store, c.get("user").id, c.get("device").id));
  });

  app.post("/me/invite", (c) => {
    if (rateLimited("selfinvite:" + c.get("user").id, 10)) return c.json({ error: "rate_limited", message: "too many links, wait a bit" }, 429);
    const store = c.get("store");
    const token = store.createInvite(c.get("user").id);
    return c.json({ url: pairingUrl(c.get("config").publicUrl, token), expires_at: store.linkExpires(token) });
  });

  // The people the caller can add to a ledger: active accounts that share a group with them, or
  // everyone for an admin.
  app.get("/users", (c) =>
    c.json(
      c
        .get("store")
        .pickable(c.get("user").id)
        .map((u) => ({ id: u.id, name: u.name })),
    ),
  );

  // ---- ledgers ----------------------------------------------------------------------------------
  app.get("/ledgers", (c) => {
    const store = c.get("store");
    const u = c.get("user");
    return c.json(
      store
        .ledgersOf(u.id)
        .map((l) => ledgerSummary(store, l, u.id))
        .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)),
    );
  });

  app.get("/ledgers/:id", (c) => {
    try {
      const store = c.get("store");
      const u = c.get("user");
      return c.json(ledgerJson(store, ledgerFor(store, c.req.param("id"), u.id), u.id, c.get("locale")));
    } catch (e) {
      return errorJson(c, e);
    }
  });

  app.post("/ledgers/:id/events", async (c) => {
    try {
      const body = await c.req.json().catch(() => null);
      if (!body || typeof body !== "object") return c.json({ error: "invalid", message: "send a JSON event" }, 400);
      const r = c.get("store").append(c.req.param("id"), body, c.get("user").id);
      return c.json(r, r.duplicate ? 200 : 201);
    } catch (e) {
      return errorJson(c, e);
    }
  });

  app.get("/ledgers/:id/entries/:entry", (c) => {
    try {
      const store = c.get("store");
      const state = ledgerFor(store, c.req.param("id"), c.get("user").id);
      const e = state.entries.get(c.req.param("entry"));
      if (!e) return c.json({ error: "not_found", message: "no such entry" }, 404);
      return c.json(entryHistory(store, state, e));
    } catch (e) {
      return errorJson(c, e);
    }
  });

  app.get("/ledgers/:id/stats", (c) => {
    try {
      const store = c.get("store");
      const state = ledgerFor(store, c.req.param("id"), c.get("user").id);
      const from = c.req.query("from");
      const to = c.req.query("to");
      return c.json(stats(store, state, c.get("locale"), isDate(from) ? from : undefined, isDate(to) ? to : undefined));
    } catch (e) {
      return errorJson(c, e);
    }
  });

  app.get("/ledgers/:id/export.csv", (c) => {
    try {
      const store = c.get("store");
      const u = c.get("user");
      const state = ledgerFor(store, c.req.param("id"), u.id);
      const name = ledgerName(store, state, u.id).replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "ledger";
      c.header("content-type", "text/csv; charset=utf-8");
      c.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv`);
      return c.body("﻿" + exportCsv(store, state, c.get("locale")));
    } catch (e) {
      return errorJson(c, e);
    }
  });

  app.get("/ledgers/:id/export.json", (c) => {
    try {
      const store = c.get("store");
      const u = c.get("user");
      const state = ledgerFor(store, c.req.param("id"), u.id);
      const name = ledgerName(store, state, u.id).replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "ledger";
      c.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}.json`);
      return c.json(exportJson(store, state));
    } catch (e) {
      return errorJson(c, e);
    }
  });

  app.get("/people", (c) => c.json(people(c.get("store"), c.get("user").id)));
  app.get("/people/totals", (c) => c.json(peopleTotals(c.get("store"), c.get("user").id)));

  app.get("/changes", (c) => {
    const store = c.get("store");
    const u = c.get("user");
    const since = Math.max(0, Number(c.req.query("since") ?? 0) || 0);
    const mine = store.ledgersOf(u.id);
    const evs = store.eventsSince(
      mine.map((l) => l.id),
      since,
    );
    // Paying back concerns two people (see audience); the others don't hear of it.
    const items = evs
      .filter((e) => {
        if (e.user === u.id) return false;
        const only = audience(store.ledgers.get(e.ledger)!, e);
        return !only || only.includes(u.id);
      })
      .map((e) => {
        const l = store.ledgers.get(e.ledger)!;
        const d = e.data ?? {};
        const entry = d.id ? l.entries.get(d.id) : undefined;
        const v = entry ? entry.versions[entry.versions.length - 1] : undefined;
        const r = e.type.startsWith("payment.") ? l.requests.get(d.id) : undefined;
        return {
          seq: e.seq,
          ledger: e.ledger,
          ledger_name: ledgerName(store, l, u.id),
          type: e.type,
          author: e.user === "system" ? "SplitIter" : (store.user(e.user)?.name ?? "?"),
          title: (d.title ?? v?.title ?? null) as string | null,
          amount: (r?.amount ?? d.amount ?? v?.amount ?? null) as number | null,
          currency: (r ? l.currency : (d.currency ?? v?.currency ?? null)) as string | null,
          // Who asked, for a pay-back request; who paid, for a repayment.
          name: r ? memberName(store, l, r.to) : v?.kind === "payment" ? memberName(store, l, v.payers[0].member) : null,
          // Set while this repayment waits for the caller: the app offers Received and Not received.
          confirm: waitsOn(l, e, u.id) ? d.id : null,
          text: noticeText(store, l, e, c.get("locale"), u.id),
        };
      });
    return c.json({ seq: evs.length ? evs[evs.length - 1].seq : Math.max(since, store.lastSeq()), items });
  });

  app.get("/rates", (c) => {
    const from = c.req.query("from") ?? "";
    const to = c.req.query("to") ?? "";
    const date = c.req.query("date") ?? today();
    if (!isCurrency(from) || !isCurrency(to) || !isDate(date)) return c.json({ error: "invalid", message: "from, to and date please" }, 400);
    const r = rateFor(c.get("store"), from, to, date);
    if (!r) return c.json({ error: "not_found", message: "no ECB exchange rate for that pair" }, 404);
    return c.json({ ...r, source: "ECB" });
  });

  // ---- photos -----------------------------------------------------------------------------------
  app.put("/photos/:id", async (c) => {
    const store = c.get("store");
    const id = c.req.param("id");
    const ledger = c.req.query("ledger") ?? "";
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return c.json({ error: "invalid", message: "photo id must be a UUID" }, 400);
    const state = store.ledgers.get(ledger);
    if (!state || !isActiveMember(state, c.get("user").id)) return c.json({ error: "not_found", message: "no such ledger" }, 404);
    const existing = store.photo(id);
    if (existing) {
      return existing.ledger === ledger ? c.json({ id }, 200) : c.json({ error: "exists", message: "photo id taken" }, 409);
    }
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.length > 2 * 1024 * 1024) return c.json({ error: "too_large", message: "photo over 2 MB; scale it down first" }, 413);
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return c.json({ error: "invalid", message: "send a JPEG" }, 415);
    writeFileSync(store.photoPath(id), buf);
    store.addPhoto(id, ledger, c.get("user").id, buf.length);
    return c.json({ id }, 201);
  });

  app.get("/photos/:id", (c) => {
    const store = c.get("store");
    const p = store.photo(c.req.param("id"));
    if (!p) return c.json({ error: "not_found", message: "no such photo" }, 404);
    const state = store.ledgers.get(p.ledger);
    if (!state || !isActiveMember(state, c.get("user").id)) return c.json({ error: "not_found", message: "no such photo" }, 404);
    c.header("content-type", "image/jpeg");
    c.header("cache-control", "private, max-age=31536000, immutable");
    return c.body(Bun.file(store.photoPath(p.id)).stream());
  });

  // ---- web push -----------------------------------------------------------------------------------
  app.get("/push/key", (c) => c.json({ key: c.get("config").vapidPublic }));

  app.post("/push/subscribe", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const endpoint = b?.endpoint;
    const p256dh = b?.keys?.p256dh;
    const auth = b?.keys?.auth;
    if (typeof endpoint !== "string" || !endpoint.startsWith("https://") || typeof p256dh !== "string" || typeof auth !== "string")
      return c.json({ error: "invalid", message: "send a PushSubscription" }, 400);
    c.get("store")
      .db.query(
        "INSERT INTO push_subs (endpoint, device_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET device_id = excluded.device_id, p256dh = excluded.p256dh, auth = excluded.auth",
      )
      .run(endpoint, c.get("device").id, p256dh, auth, new Date().toISOString());
    return c.json({ ok: true });
  });

  app.post("/push/unsubscribe", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    c.get("store").db.query("DELETE FROM push_subs WHERE endpoint = ? AND device_id = ?").run(String(b?.endpoint ?? ""), c.get("device").id);
    return c.json({ ok: true });
  });

  // ---- live updates -------------------------------------------------------------------------------
  app.get("/stream", (c) => {
    const user = c.get("user").id;
    return streamSSE(c, async (stream) => {
      const queue: { ledger: string; seq: number }[] = [];
      let wake: (() => void) | null = null;
      const off = subscribe(user, (ledger, seq) => {
        queue.push({ ledger, seq });
        wake?.();
      });
      stream.onAbort(() => {
        off();
        wake?.();
      });
      await stream.writeSSE({ event: "hello", data: "{}" });
      while (!stream.aborted) {
        if (!queue.length) {
          await new Promise<void>((r) => {
            wake = r;
            setTimeout(r, 25_000);
          });
          wake = null;
        }
        if (stream.aborted) break;
        if (!queue.length) {
          await stream.writeSSE({ event: "ping", data: "{}" });
          continue;
        }
        const ev = queue.shift()!;
        // A ledger everyone agreed to delete is gone: pages of it go home instead of reloading.
        const deleted = !!c.get("store").ledgers.get(ev.ledger)?.deleted;
        await stream.writeSSE({ event: "ledger", data: JSON.stringify({ ...ev, deleted }) });
      }
      off();
    });
  });

  // ---- admin ----------------------------------------------------------------------------------------
  const admin = new Hono<Env>();
  admin.use("*", requireApiAdmin);

  // People who were invited and have not joined come first, then those who joined, then disabled.
  admin.get("/users", (c) => {
    const store = c.get("store");
    const pub = c.get("config").publicUrl;
    return c.json(
      store.usersByStatus().map((u) => ({
        ...meJson(u),
        disabled: u.disabled,
        status: statusOf(u),
        last_seen_at: store.lastSeen(u.id),
        invite: inviteJson(store, pub, u.id),
        devices: store.devices(u.id),
        groups: store.groupsOf(u.id),
      })),
    );
  });

  // Groups decide who sees whom: people pick only accounts that share a group with them.
  admin.get("/groups", (c) => c.json(c.get("store").groups()));

  admin.post("/groups", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const name = groupName(b?.name);
    if (!name) return c.json({ error: "invalid", message: "name must be 1 to 60 characters" }, 422);
    return c.json(c.get("store").createGroup(name), 201);
  });

  admin.post("/groups/:id", async (c) => {
    const store = c.get("store");
    const b = await c.req.json().catch(() => ({}));
    const name = groupName(b?.name);
    if (!name) return c.json({ error: "invalid", message: "name must be 1 to 60 characters" }, 422);
    if (!store.renameGroup(c.req.param("id"), name)) return c.json({ error: "not_found", message: "no such group" }, 404);
    return c.json(store.group(c.req.param("id")));
  });

  admin.delete("/groups/:id", (c) => {
    const ok = c.get("store").deleteGroup(c.req.param("id"));
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found", message: "no such group" }, 404);
  });

  admin.post("/groups/:id/users", async (c) => {
    const store = c.get("store");
    const g = store.group(c.req.param("id"));
    if (!g) return c.json({ error: "not_found", message: "no such group" }, 404);
    const b = await c.req.json().catch(() => ({}));
    const u = store.user(String(b?.user ?? ""));
    if (!u) return c.json({ error: "not_found", message: "no such user" }, 404);
    store.addToGroup(g.id, u.id);
    return c.json(store.group(g.id));
  });

  admin.delete("/groups/:id/users/:user", (c) => {
    const store = c.get("store");
    const g = store.group(c.req.param("id"));
    if (!g) return c.json({ error: "not_found", message: "no such group" }, 404);
    store.removeFromGroup(g.id, c.req.param("user"));
    return c.json(store.group(g.id));
  });

  admin.post("/users", async (c) => {
    const store = c.get("store");
    const b = await c.req.json().catch(() => ({}));
    const name = String(b?.name ?? "").trim();
    if (name.length < 1 || name.length > 60) return c.json({ error: "invalid", message: "name must be 1 to 60 characters" }, 422);
    const email = typeof b?.email === "string" ? b.email.trim() : "";
    // Checked before the account exists, so a bad email doesn't leave a half-made user behind.
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "invalid", message: "that email address is not valid" }, 422);
    if (email && store.userByEmail(email)) return c.json({ error: "exists", message: "another account has that email" }, 409);
    const u = store.createUser(name, !!b?.admin);
    if (email) store.setEmail(u.id, email);
    const token = store.createInvite(u.id, "pair", c.get("user").id);
    return c.json({ user: meJson(store.user(u.id)!), invite_url: pairingUrl(c.get("config").publicUrl, token) }, 201);
  });

  admin.post("/users/:id", async (c) => {
    const store = c.get("store");
    const u = store.user(c.req.param("id"));
    if (!u) return c.json({ error: "not_found", message: "no such user" }, 404);
    const b = await c.req.json().catch(() => ({}));
    if (u.id === c.get("user").id && (b.disabled === true || b.admin === false))
      return c.json({ error: "invalid", message: "you can't disable or demote yourself" }, 422);
    const patch: any = {};
    if (typeof b.name === "string" && b.name.trim()) patch.name = b.name.trim().slice(0, 60);
    if (typeof b.admin === "boolean") patch.admin = b.admin;
    if (typeof b.disabled === "boolean") patch.disabled = b.disabled;
    // Someone with a password signs in with an email or an alias; keep at least one.
    const email = b.email !== undefined ? (b.email ? String(b.email).trim() : null) : u.email;
    const alias = b.alias !== undefined ? (b.alias ? String(b.alias).trim() : null) : u.alias;
    if (u.has_password && !email && !alias) return c.json({ error: "name_required", message: tr(c)("admin.signin.keep") }, 422);
    try {
      // Admins never set passwords; they hand out a reset link (POST /users/:id/reset).
      if (b.email !== undefined) store.setEmail(u.id, b.email ? String(b.email) : null);
      if (b.alias !== undefined) store.setAlias(u.id, b.alias ? String(b.alias) : null);
    } catch (e) {
      return errorJson(c, e);
    }
    store.updateUser(u.id, patch);
    return c.json(meJson(store.user(u.id)!));
  });

  // An invite for someone who has not joined (it ends the old one), or a device link for one who has.
  admin.post("/users/:id/invite", (c) => {
    const store = c.get("store");
    const u = store.user(c.req.param("id"));
    if (!u || u.disabled) return c.json({ error: "not_found", message: "no such active user" }, 404);
    const token = store.createInvite(u.id, "pair", c.get("user").id);
    return c.json({ invite_url: pairingUrl(c.get("config").publicUrl, token), expires_at: store.linkExpires(token) });
  });

  admin.delete("/users/:id/invite", (c) => {
    const ok = c.get("store").cancelInvite(c.req.param("id"));
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found", message: "no pending invite" }, 404);
  });

  admin.post("/users/:id/reset", (c) => {
    const store = c.get("store");
    const u = store.user(c.req.param("id"));
    if (!u || u.disabled) return c.json({ error: "not_found", message: "no such active user" }, 404);
    return c.json({ reset_url: resetUrl(c.get("config").publicUrl, store.createInvite(u.id, "reset")) });
  });

  admin.delete("/devices/:id", (c) => {
    const ok = c.get("store").revokeDevice(c.req.param("id"));
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found", message: "no such device" }, 404);
  });

  app.route("/admin", admin);
  return app;
}
