// Web Push to browsers of ledger members who have it on. VAPID keys are made on first start.

import * as webpush from "web-push";
import { audience, memberOfUser, type StoredEvent } from "./domain";
import { pickLocale, translator } from "./i18n";
import { ledgerName, noticeText, waitsOn } from "./present";
import type { Store } from "./store";

export function setupPush(store: Store, publicUrl: string) {
  let pub = store.setting("vapid_public");
  let priv = store.setting("vapid_private");
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey;
    priv = k.privateKey;
    store.setSetting("vapid_public", pub);
    store.setSetting("vapid_private", priv);
  }
  webpush.setVapidDetails(publicUrl, pub, priv);

  store.onEvent((ledgerId, ev) => {
    void notify(store, ledgerId, ev).catch((e) => console.error("push failed", e));
  });
  return pub;
}

// Changes nobody needs a buzz for. Agreeing to delete the ledger is one: the asker hears once
// everyone agreed, when the ledger goes.
const QUIET = new Set(["category.added", "category.updated", "category.removed", "rule.updated", "member.renamed", "ledger.delete_confirmed", "ledger.restored"]);

async function notify(store: Store, ledgerId: string, ev: StoredEvent) {
  if (QUIET.has(ev.type)) return;
  const state = store.ledgers.get(ledgerId);
  if (!state) return;
  // Paying back concerns two people; the rest of the ledger isn't buzzed for it.
  const only = audience(state, ev);
  const users = state.members
    .filter((m) => m.user && !m.left && m.user !== ev.user && (!only || only.includes(m.user)))
    .map((m) => m.user!);
  if (!users.length) return;
  const marks = users.map(() => "?").join(",");
  const subs = store.db
    .query(
      `SELECT s.endpoint, s.p256dh, s.auth, d.user_id FROM push_subs s JOIN devices d ON d.id = s.device_id
       WHERE d.revoked_at IS NULL AND d.user_id IN (${marks})`,
    )
    .all(...users) as any[];
  for (const s of subs) {
    const u = store.user(s.user_id);
    if (!u || !memberOfUser(state, u.id)) continue;
    const locale = pickLocale(u.locale, null);
    const t = translator(locale);
    const paying = ev.type.startsWith("payment.") || ev.type.startsWith("settlement.");
    const page = `/l/${ledgerId}?tab=balances`;
    // A repayment waiting for this person: Received and Not received open their dialogs.
    const actions = waitsOn(state, ev, u.id)
      ? [
          { action: "received", title: t("pay.received"), url: `${page}&dialog=received&e=${ev.data.id}` },
          { action: "notreceived", title: t("pay.notreceived"), url: `${page}&dialog=notreceived&e=${ev.data.id}` },
        ]
      : [];
    const payload = JSON.stringify({
      title: ledgerName(store, state, u.id),
      body: noticeText(store, state, ev, locale, u.id),
      // A deleted ledger can't be opened; home is where it was.
      url: state.deleted ? "/" : paying || actions.length ? page : `/l/${ledgerId}`,
      tag: ledgerId,
      actions,
    });
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
        TTL: 86400,
      });
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        store.db.query("DELETE FROM push_subs WHERE endpoint = ?").run(s.endpoint);
      } else console.error("push to", new URL(s.endpoint).host, "failed:", e?.statusCode ?? e);
    }
  }
}
