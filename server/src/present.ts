// Turns ledger state into what clients show: JSON for the API, activity lines, stats, exports.

import {
  allocations,
  balances,
  BUILTIN_CATEGORIES,
  categoryOf,
  converted,
  current,
  deleteVoters,
  displayName,
  dueOccurrences,
  effects,
  type EntryState,
  type LedgerState,
  memberOfUser,
  nextOccurrence,
  paySite,
  receiverOf,
  repaymentOf,
  requestStatus,
  settle,
  type StoredEvent,
} from "./domain";
import { today } from "./dates";
import { digits, format } from "./money";
import { type Locale, translator } from "./i18n";
import type { Store } from "./store";

/** A member's shown name: the account's current name when linked. */
export function memberName(store: Store, state: LedgerState, mid: string): string {
  const m = state.members.find((x) => x.id === mid);
  if (!m) return "?";
  if (m.user) return store.user(m.user)?.name ?? m.name;
  return m.name;
}

export function ledgerName(store: Store, state: LedgerState, user: string): string {
  if (state.kind === "group") return state.name;
  const other = state.members.find((m) => m.user !== user);
  return other ? memberName(store, state, other.id) : displayName(state, user);
}

/**
 * Every category the ledger knows, removed ones included so old entries keep their name and
 * emoji. Pickers leave out the removed ones (`removed`), except the one an entry has already.
 */
export function categoryList(state: LedgerState, locale: Locale) {
  const t = translator(locale);
  return [
    ...BUILTIN_CATEGORIES.map((c) => ({ id: c.id, name: t("cat." + c.id), emoji: c.emoji, builtin: true, removed: false })),
    ...state.categories.map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, builtin: false, removed: c.removed })),
  ];
}

export function categoryLabel(state: LedgerState, id: string | null, locale: Locale) {
  const c = categoryOf(state, id);
  if (!c) return null;
  return { emoji: c.emoji, name: c.builtin ? translator(locale)("cat." + c.id) : c.name! };
}

export function entryTitle(store: Store, state: LedgerState, e: EntryState, locale: Locale): string {
  const v = current(e);
  if (v.title) return v.title;
  const t = translator(locale);
  const from = memberName(store, state, v.payers[0]?.member);
  const to = memberName(store, state, v.split.parts[0]?.member);
  return t(v.kind === "payment" ? "payment.title" : "transfer.title", { from, to });
}

function userName(store: Store, id: string) {
  if (id === "system") return "SplitIter";
  return store.user(id)?.name ?? "?";
}

export function entryJson(store: Store, state: LedgerState, e: EntryState, locale: Locale) {
  const v = current(e);
  const first = e.versions[0];
  return {
    id: e.id,
    version: v.version,
    kind: v.kind,
    title: entryTitle(store, state, e, locale),
    raw_title: v.title,
    date: v.date,
    currency: v.currency,
    amount: v.amount,
    rate: v.rate,
    payers: v.payers,
    split: v.split,
    category: v.category,
    note: v.note,
    photo: v.photo,
    rule: v.rule,
    occurrence: v.occurrence,
    converted: converted(state, v),
    effects: [...effects(state, v)].map(([member, amount]) => ({ member, amount })),
    voided: e.voided,
    // A repayment that waits for its receiver counts in no balance yet; "Not received" undid it.
    waiting: e.waiting,
    waiting_since: e.waitingSince,
    request: e.request,
    not_received: e.notReceived ? { at: e.notReceived.at, message: e.notReceived.message } : null,
    created_by: userName(store, first.by),
    created_at: first.at,
    updated_by: userName(store, v.by),
    updated_at: v.at,
  };
}

export function sortedEntries(state: LedgerState): EntryState[] {
  return [...state.entries.values()].sort((a, b) => {
    const da = current(a).date;
    const db = current(b).date;
    if (da !== db) return da < db ? 1 : -1;
    return a.versions[0].at < b.versions[0].at ? 1 : -1;
  });
}

export function describe(store: Store, state: LedgerState, ev: StoredEvent, locale: Locale): string {
  const t = translator(locale);
  const a = userName(store, ev.user);
  const d = ev.data;
  const money = (n: number, c: string) => format(n, c, locale);
  const titleOf = (id: string) => {
    const e = state.entries.get(id);
    return e ? entryTitle(store, state, e, locale) : "?";
  };
  switch (ev.type) {
    case "ledger.created":
      return t("act.ledger.created", { a, name: ledgerName(store, state, ev.user) });
    case "ledger.updated":
      return t("act.ledger.updated", { a, name: d.name });
    case "member.added":
    case "member.renamed":
      return t("act." + ev.type, { a, name: d.user ? userName(store, d.user) : d.name });
    case "member.linked":
    case "member.left":
    case "member.rejoined":
      return t("act." + ev.type, { a, name: memberName(store, state, d.id) });
    case "category.added":
    case "category.updated":
      return t("act." + ev.type, { a, name: `${d.emoji} ${d.name}` });
    case "category.removed": {
      const c = state.categories.find((x) => x.id === d.id);
      return t("act.category.removed", { a, name: c ? `${c.emoji} ${c.name}` : "?" });
    }
    case "entry.created": {
      if (d.kind === "payment" || d.kind === "transfer") {
        return t("act.entry.created." + d.kind, {
          a,
          from: memberName(store, state, d.payers[0].member),
          to: memberName(store, state, d.split.parts[0].member),
          amount: money(d.amount, d.currency),
        });
      }
      const key = ev.user === "system" ? "act.entry.created.auto" : "act.entry.created";
      return t(key, { a, title: d.title, amount: money(d.amount, d.currency) });
    }
    case "entry.revised":
      return t("act.entry.revised", { a, title: d.title || titleOf(d.id), amount: money(d.amount, d.currency) });
    case "entry.voided":
    case "entry.restored":
      return t("act." + ev.type, { a, title: titleOf(d.id) });
    case "rule.created":
    case "rule.updated":
      return t("act." + ev.type, { a, title: d.template.title });
    case "rule.stopped":
    case "rule.skipped": {
      const r = state.rules.get(d.id);
      return t("act." + ev.type, { a, title: r?.template.title ?? "?", date: d.occurrence ?? "" });
    }
    case "payment.requested":
    case "payment.link_set":
    case "payment.cancelled":
    case "payment.reminded": {
      const r = state.requests.get(d.id);
      return t("act." + ev.type, { a, name: r ? memberName(store, state, r.from) : "?", amount: r ? money(r.amount, state.currency) : "" });
    }
    case "settlement.confirmed":
    case "settlement.disputed": {
      const e = state.entries.get(d.id);
      const v = e ? e.versions[e.versions.length - 1] : null;
      const params = {
        a,
        from: v ? memberName(store, state, v.payers[0].member) : "?",
        to: v ? memberName(store, state, v.split.parts[0].member) : "?",
        amount: v ? money(v.amount, v.currency) : "",
      };
      if (ev.type === "settlement.confirmed" && ev.user === "system") return t("act.settlement.confirmed.auto", params);
      return t("act." + ev.type, params);
    }
    default:
      return t("act." + ev.type, { a });
  }
}

/**
 * A notification's text for `user`: the activity line, except for paying back, where it speaks to
 * the person it is for ("Anna asks you to pay back € 20.00").
 */
export function noticeText(store: Store, state: LedgerState, ev: StoredEvent, locale: Locale, user: string): string {
  const t = translator(locale);
  const d = ev.data ?? {};
  const a = userName(store, ev.user);
  switch (ev.type) {
    case "payment.requested":
    case "payment.link_set":
    case "payment.cancelled":
    case "payment.reminded": {
      const r = state.requests.get(d.id);
      if (!r) break;
      return t("push." + ev.type, { a, name: memberName(store, state, r.to), amount: format(r.amount, state.currency, locale) });
    }
    case "settlement.disputed": {
      const e = state.entries.get(d.id);
      if (!e) break;
      const v = current(e);
      const text = t("push.settlement.disputed", { a, amount: format(v.amount, v.currency, locale) });
      return d.message ? t("push.withmessage", { text, message: d.message }) : text;
    }
    case "entry.created":
    case "entry.revised": {
      const e = state.entries.get(d.id);
      if (!e || !e.waiting || receiverOf(state, current(e)) !== user) break;
      const v = current(e);
      return t("push.settlement.claimed", { name: memberName(store, state, v.payers[0].member), amount: format(v.amount, v.currency, locale) });
    }
  }
  return describe(store, state, ev, locale);
}

/** Whether the event is a repayment that now waits for `user` to say Received or Not received. */
export function waitsOn(state: LedgerState, ev: StoredEvent, user: string): boolean {
  if (ev.type !== "entry.created" && ev.type !== "entry.revised") return false;
  const e = state.entries.get(ev.data?.id);
  return !!e && e.waiting && !e.voided && receiverOf(state, current(e)) === user;
}

export function ledgerSummary(store: Store, state: LedgerState, user: string) {
  const me = memberOfUser(state, user);
  return {
    id: state.id,
    kind: state.kind,
    name: ledgerName(store, state, user),
    currency: state.currency,
    archived: state.archived,
    balance: me ? (balances(state).get(me.id) ?? 0) : 0,
    seq: state.seq,
    members: state.members.filter((m) => !m.left).length,
    updated_at: state.updatedAt,
  };
}

export function ledgerJson(store: Store, state: LedgerState, user: string, locale: Locale) {
  const bal = balances(state);
  const day = today();
  const me = memberOfUser(state, user);
  return {
    id: state.id,
    kind: state.kind,
    name: ledgerName(store, state, user),
    raw_name: state.name,
    currency: state.currency,
    archived: state.archived,
    seq: state.seq,
    me: me?.id ?? null,
    members: state.members.map((m) => {
      const u = m.user ? store.user(m.user) : null;
      return {
        id: m.id,
        name: memberName(store, state, m.id),
        user: m.user,
        guest: !m.user,
        left: m.left,
        balance: bal.get(m.id) ?? 0,
        iban: u?.iban ?? null,
      };
    }),
    entries: sortedEntries(state).map((e) => entryJson(store, state, e, locale)),
    delete_request: deleteRequestJson(store, state),
    // `requested`: what open pay-back requests from `from` to `to` ask for together, so a client
    // can warn when a new one would ask for more than the debt.
    settle: settle(state).map((t) => ({ ...t, requested: requestedSum(state, t.from, t.to) })),
    requests: requestsJson(state),
    rules: [...state.rules.values()].map((r) => ({
      id: r.id,
      mode: r.mode,
      every: r.every,
      interval: r.interval,
      start: r.start,
      end: r.end,
      template: r.template,
      stopped: r.stopped,
      next: nextOccurrence(r, day),
    })),
    due: dueList(state, day),
    categories: categoryList(state, locale),
    activity: store.recentEvents(state.id, 200).map((ev) => ({
      seq: ev.seq,
      at: ev.at,
      author: userName(store, ev.user),
      type: ev.type,
      text: describe(store, state, ev, locale),
    })),
  };
}

/**
 * The open request to delete the ledger: who asked (a member ID) and when, who agreed and whose
 * answer is still missing. Null when nobody asked.
 */
export function deleteRequestJson(store: Store, state: LedgerState) {
  const r = state.deleteRequest;
  if (!r) return null;
  const memberOf = (u: string) => memberOfUser(state, u)?.id ?? null;
  const voters = deleteVoters(state, store.ctx());
  return {
    id: r.id,
    by: memberOf(r.by),
    at: r.at,
    agreed: voters.filter((u) => r.agreed.has(u)).map(memberOf).filter((m): m is string => !!m),
    waiting: voters.filter((u) => !r.agreed.has(u)).map(memberOf).filter((m): m is string => !!m),
  };
}

/** What the requests from `from` to `to` that are still open or waiting ask for together. */
export function requestedSum(state: LedgerState, from: string, to: string): number {
  return [...state.requests.values()]
    .filter((r) => r.from === from && r.to === to && ["open", "waiting"].includes(requestStatus(state, r)))
    .reduce((a, r) => a + r.amount, 0);
}

/**
 * The pay-back requests still going, oldest first: open, or `waiting` while their repayment waits
 * for the asker. `link_site` names a known payment site; `payment` is the repayment's entry ID.
 */
export function requestsJson(state: LedgerState) {
  return [...state.requests.values()]
    .map((r) => ({ r, status: requestStatus(state, r) }))
    .filter(({ status }) => status === "open" || status === "waiting")
    .sort((a, b) => (a.r.at < b.r.at ? -1 : 1))
    .map(({ r, status }) => ({
      id: r.id,
      from: r.from,
      to: r.to,
      amount: r.amount,
      at: r.at,
      status,
      link: r.link,
      link_at: r.linkAt,
      link_site: paySite(r.link),
      payment: repaymentOf(state, r.id)?.id ?? null,
      not_received: r.notReceived,
    }));
}

export function dueList(state: LedgerState, day = today()) {
  return [...state.rules.values()]
    .filter((r) => r.mode === "confirm")
    .flatMap((r) =>
      dueOccurrences(r, day).map((o) => ({
        rule: r.id,
        occurrence: o,
        title: r.template.title,
        amount: r.template.amount,
        currency: r.template.currency,
      })),
    );
}

export function entryHistory(store: Store, state: LedgerState, e: EntryState) {
  return {
    id: e.id,
    voided: e.voided,
    versions: e.versions.map((v) => ({ ...v, by: userName(store, v.by), converted: converted(state, v) })),
  };
}

/** Per person, per currency: the sum of suggested settle payments between me and them. */
export function people(store: Store, user: string) {
  const totals = new Map<string, { key: string; name: string; user: string | null; totals: Map<string, number> }>();
  for (const state of store.ledgersOf(user)) {
    const me = memberOfUser(state, user);
    if (!me) continue;
    for (const tr of settle(state)) {
      let other: string;
      let sign: number;
      if (tr.to === me.id) {
        other = tr.from;
        sign = 1;
      } else if (tr.from === me.id) {
        other = tr.to;
        sign = -1;
      } else continue;
      const m = state.members.find((x) => x.id === other)!;
      const key = m.user ? "u:" + m.user : "g:" + state.id + ":" + m.id;
      const row = totals.get(key) ?? { key, name: memberName(store, state, m.id), user: m.user, totals: new Map() };
      row.totals.set(state.currency, (row.totals.get(state.currency) ?? 0) + sign * tr.amount);
      totals.set(key, row);
    }
  }
  return [...totals.values()]
    .map((r) => ({
      key: r.key,
      name: r.name,
      user: r.user,
      totals: [...r.totals].filter(([, a]) => a !== 0).map(([currency, amount]) => ({ currency, amount })),
    }))
    .filter((r) => r.totals.length)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** My net balance over everyone, per currency: the per-person totals added up, largest first, zeros left out. */
export function peopleTotals(store: Store, user: string) {
  const sums = new Map<string, number>();
  for (const p of people(store, user)) {
    for (const t of p.totals) sums.set(t.currency, (sums.get(t.currency) ?? 0) + t.amount);
  }
  return [...sums]
    .filter(([, amount]) => amount !== 0)
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.currency.localeCompare(b.currency));
}

/** Expense stats in ledger currency: total, per category, per member (paid and share), per month. */
export function stats(store: Store, state: LedgerState, locale: Locale, from?: string, to?: string) {
  const byCategory = new Map<string, number>();
  const byMember = new Map<string, { paid: number; share: number }>();
  const byMonth = new Map<string, number>();
  let total = 0;
  for (const e of state.entries.values()) {
    if (e.voided) continue;
    const v = current(e);
    if (v.kind !== "expense") continue;
    if (from && v.date < from) continue;
    if (to && v.date > to) continue;
    const c = converted(state, v);
    total += c;
    const cat = v.category ?? "none";
    byCategory.set(cat, (byCategory.get(cat) ?? 0) + c);
    const month = v.date.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + c);
    const { paid, owed } = allocations(state, v);
    for (const [m, a] of paid) {
      const row = byMember.get(m) ?? { paid: 0, share: 0 };
      row.paid += a;
      byMember.set(m, row);
    }
    for (const [m, a] of owed) {
      const row = byMember.get(m) ?? { paid: 0, share: 0 };
      row.share += a;
      byMember.set(m, row);
    }
  }
  const labels = categoryList(state, locale);
  const t = translator(locale);
  return {
    currency: state.currency,
    total,
    by_category: [...byCategory]
      .map(([category, amount]) => {
        const l = labels.find((x) => x.id === category);
        return { category, name: l?.name ?? t("form.category.none"), emoji: l?.emoji ?? "🏷️", amount };
      })
      .sort((a, b) => b.amount - a.amount),
    by_member: state.members
      .filter((m) => byMember.has(m.id))
      .map((m) => ({ member: m.id, name: memberName(store, state, m.id), ...byMember.get(m.id)! })),
    by_month: [...byMonth].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, amount]) => ({ month, amount })),
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const decimal = (n: number, currency: string) => {
  const d = digits(currency);
  return (n / 10 ** d).toFixed(d);
};

export function exportCsv(store: Store, state: LedgerState, locale: Locale): string {
  const head = ["date", "kind", "title", "category", "amount", "currency", "rate", `amount_${state.currency}`, "paid_by", "note", "deleted"];
  for (const m of state.members) head.push(`balance_effect_${memberName(store, state, m.id)}`);
  const rows = [head];
  for (const e of sortedEntries(state)) {
    const v = current(e);
    const eff = effects(state, v);
    const row = [
      v.date,
      v.kind,
      entryTitle(store, state, e, locale),
      categoryLabel(state, v.category, locale)?.name ?? "",
      decimal(v.amount, v.currency),
      v.currency,
      v.rate ?? "",
      decimal(converted(state, v), state.currency),
      v.payers.map((p) => `${memberName(store, state, p.member)} ${decimal(p.amount, v.currency)}`).join(" + "),
      v.note ?? "",
      e.voided ? "yes" : "",
    ];
    for (const m of state.members) row.push(e.voided ? "" : decimal(eff.get(m.id) ?? 0, state.currency));
    rows.push(row);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function exportJson(store: Store, state: LedgerState) {
  return {
    format: "splititer-events-v1",
    ledger: state.id,
    currency: state.currency,
    exported_at: new Date().toISOString(),
    users: Object.fromEntries(
      state.members.filter((m) => m.user).map((m) => [m.user!, store.user(m.user!)?.name ?? m.name]),
    ),
    events: store.events(state.id),
  };
}
