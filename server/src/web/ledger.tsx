/** @jsxImportSource hono/jsx */
// Ledger pages: entries, balances and settling, activity, stats, more; the entry form and history.

import { Hono } from "hono";
import {
  balances,
  converted,
  current,
  effects as entryEffects,
  type Entry,
  type EntryState,
  isActiveMember,
  type LedgerState,
  memberOfUser,
  nextOccurrence,
  type PayRequest,
  paySite,
  requestStatus,
  settle,
} from "../domain";
import { dateOf, isDate, today } from "../dates";
import type { Env } from "../http";
import { prettyIban } from "../http";
import type { Locale, T } from "../i18n";
import { format, isCurrency, parseAmount, plain } from "../money";
import {
  categoryLabel,
  categoryList,
  describe,
  dueList,
  entryTitle,
  ledgerName,
  memberName,
  requestedSum,
  sortedEntries,
  stats,
} from "../present";
import { rateFor } from "../rates";
import { newId, type Store } from "../store";
import {
  Avatar,
  AvatarToggle,
  Badge,
  dateLabel,
  Empty,
  HeroCard,
  HeroChip,
  Icon,
  icons,
  mediumDate,
  mediumDateTime,
  MoneyPill,
  moneyTone,
  Notice,
  Page,
  SectionHeader,
  signedMoney,
} from "./layout";
import type { ShapeName } from "./shapes";
import { back, base, errMsg, Flash, qrSvg, refused, tr, type WebCtx } from "./routes";
import { MonthChart, StatBar } from "./stats";
import { closeHref, CurrencyDialog, CurrencyPill, Dialog, DialogActions, HintButton, HintDialog, isHint, openHref } from "./dialogs";
import { DeleteEntryDialog, LedgerDialog, pathOf, type Typed } from "./ledgerDialogs";
import { ActionRow, IconBadge, Row, TagPill } from "./parts";

/** The app's tabs, in its order. "more" has no tab: the top bar's menu opens it. */
const TABS = ["entries", "balances", "stats", "recurring", "members", "activity"] as const;
type Tab = (typeof TABS)[number] | "more";

function ledgerOr404(c: WebCtx): LedgerState | null {
  const s = c.get("store").ledgers.get(c.req.param("id") ?? "");
  if (!s || !isActiveMember(s, c.get("user").id)) return null;
  return s;
}

function notFound(c: WebCtx) {
  const t = tr(c);
  return c.html(
    <Page {...base(c)} title={t("error.notfound")} nav="home" back="/">
      <Empty icon={icons.info} text={t("error.notfound")} />
    </Page>,
    404,
  );
}

/** Appends one event and redirects; errors come back as a message on the target page. */
function act(c: WebCtx, state: LedgerState, type: string, data: any, to: string, ok?: string) {
  try {
    c.get("store").append(state.id, { id: newId(), type, data }, c.get("user").id);
  } catch (e) {
    return back(c, to, { err: errMsg(e, tr(c)) });
  }
  return back(c, to, ok ? { ok } : undefined);
}

/** An address from a dialog's form (`back` or `here`) when it is a page of this ledger, else `to`. */
function ownPage(f: FormData, key: "back" | "here", state: LedgerState, to: string): string {
  const b = String(f.get(key) ?? "");
  // A dialog over one of the ledger's forms (the entry form's new category) goes back to that form.
  const form = key === "back" && /^\/l\/[^/?]+\/(add|e\/[^/?]+\/edit|rules\/(new|[^/?]+\/edit))(\?|$)/.test(b);
  return b === `/l/${state.id}` || b.startsWith(`/l/${state.id}?`) || (form && b.startsWith(`/l/${state.id}/`)) ? b : to;
}

/** EPC QR ("SEPA credit transfer") payload, understood by European banking apps. */
function epc(name: string, iban: string, amountCents: number, text: string): string {
  return ["BCD", "002", "1", "SCT", "", name.slice(0, 70), iban, `EUR${(amountCents / 100).toFixed(2)}`, "", "", text.slice(0, 140)].join("\n");
}

/** The EPC QR code for settle-up payment `i`, when its receiver has an IBAN and the ledger is in EUR. */
async function settleQr(store: Store, state: LedgerState, user: string, i: number): Promise<{ svg: string; iban: string } | null> {
  const y = settle(state)[i];
  if (!y || state.currency !== "EUR") return null;
  const m = state.members.find((x) => x.id === y.to);
  const iban = m?.user ? store.user(m.user)?.iban : null;
  if (!iban) return null;
  return { iban, svg: await qrSvg(epc(memberName(store, state, y.to), iban, y.amount, `SplitIter: ${ledgerName(store, state, user)}`)) };
}

function Tabs({ id, tab, t, name }: { id: string; tab: Tab; t: T; name: string }) {
  return (
    <nav class="tabs" aria-label={name}>
      {TABS.map((x) => (
        <a href={`/l/${id}?tab=${x}`} class={x === tab ? "tab active" : "tab"} aria-current={x === tab ? "page" : undefined}>
          {t("tab." + x)}
        </a>
      ))}
    </nav>
  );
}

/**
 * The emoji of an entry on a shape and colour that tell its kind apart at a glance, as the app's
 * EntryBadge: payments a clover, money given a six-sided cookie, income a sun, expenses a cookie.
 */
function EntryBadge({ state, entry, locale, size = 44, voided }: { state: LedgerState; entry: Entry; locale: Locale; size?: 44 | 56; voided?: boolean }) {
  const emoji =
    entry.kind === "payment" ? "🤝" : entry.kind === "transfer" ? "💸" : (categoryLabel(state, entry.category, locale)?.emoji ?? "🏷️");
  const [shape, tone]: [ShapeName, string] = voided
    ? ["cookie4Sided", "zero"]
    : entry.kind === "payment"
      ? ["clover4Leaf", "pos"]
      : entry.kind === "transfer"
        ? ["cookie6Sided", "tertiary"]
        : entry.kind === "income"
          ? ["sunny", "primary"]
          : ["cookie4Sided", "secondary"];
  return (
    <Badge shape={shape} tone={tone} size={size}>
      {emoji}
    </Badge>
  );
}

/** "Anna, Bram and Cleo" in the page's language. */
function listNames(names: string[], locale: Locale): string {
  return new Intl.ListFormat(locale === "nl" ? "nl-NL" : "en-GB", { type: "conjunction" }).format(names);
}

export function ledgerRoutes() {
  const app = new Hono<Env>();

  // ---- the ledger page ----------------------------------------------------------------------------
  app.get("/:id", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return ledgerPage(c, state);
  });

  /**
   * The ledger page, with the dialog its address names. `typed` is a refused dialog form: the page
   * comes back with that dialog open, what was typed and why, on the page the dialog was opened on.
   */
  async function ledgerPage(c: WebCtx, state: LedgerState, typed?: Typed) {
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const u = c.get("user");
    const me = memberOfUser(state, u.id)!;
    const bal = balances(state);
    // A refused dialog form comes back from its POST address; the page is the one it came from.
    const here = typed?.here ?? c.req.url;
    const query = (k: string) => (typed ? (new URL(here, "http://x").searchParams.get(k) ?? undefined) : c.req.query(k));
    const q = query("tab") ?? "";
    const tab: Tab = (TABS as readonly string[]).includes(q) ? (q as Tab) : "entries";
    const name = ledgerName(store, state, u.id);
    const ro = state.archived;
    const ctx: TabCtx = { c, state, t, locale, me: me.id, bal, ro };
    const body =
      tab === "entries" ? (
        <EntriesTab {...ctx} />
      ) : tab === "balances" ? (
        await BalancesTab(ctx)
      ) : tab === "stats" ? (
        <StatsTab {...ctx} />
      ) : tab === "recurring" ? (
        <RecurringTab {...ctx} />
      ) : tab === "members" ? (
        <MembersTab {...ctx} />
      ) : (
        <ActivityTab {...ctx} />
      );

    // The hero: your balance here as the big number, with members, spending and a way to settle.
    const mine = bal.get(me.id) ?? 0;
    const count = state.members.filter((m) => !m.left).length;
    const spent = stats(store, state, locale).total;
    const actions = (
      <a class="icon-btn" href={openHref(here, "menu")} aria-label={t("ledger.more")} title={t("ledger.more")}>
        <Icon d={icons.moreVert} />
      </a>
    );
    return c.html(
      <Page
        {...base(c)}
        title={name}
        nav="home"
        back="/"
        ledger={state.id}
        actions={actions}
        // With no expenses yet, the empty list's own button is the one way to add the first.
        fab={ro || tab !== "entries" || state.entries.size === 0 ? null : { href: `/l/${state.id}/add`, label: t("ledger.addexpense") }}
      >
        {!typed && <Flash c={c} />}
        <HeroCard tone={mine === 0 ? "primary" : moneyTone(mine)} class="ledger-hero">
          {mine === 0 ? (
            <span class="hero-headline">{t("hero.zero")}</span>
          ) : (
            <>
              <span class="hero-label">{t(mine > 0 ? "hero.get" : "hero.owe")}</span>
              <span class="hero-amount">{format(Math.abs(mine), state.currency, locale)}</span>
            </>
          )}
          <span class="hero-chips">
            {state.kind === "group" && <HeroChip icon={icons.groups}>{count}</HeroChip>}
            {spent > 0 && <HeroChip icon={icons.receiptLong}>{t("ledger.spent", { amount: format(spent, state.currency, locale) })}</HeroChip>}
            <HeroChip>{state.currency}</HeroChip>
          </span>
          {!ro && (settle(state).length > 0 || payCards(state, me.id).length > 0) && (
            <a class="btn hero-btn" href={`/l/${state.id}?tab=balances`}>
              {t("settle.title")}
              <Icon d={icons.arrowForward} size={18} />
            </a>
          )}
        </HeroCard>
        <Tabs id={state.id} tab={tab} t={t} name={name} />
        <div id="tab-body">
          {state.deleteRequest && <DeleteRequestCard c={c} state={state} here={here} />}
          {ro && (
            <Notice kind="info">
              <span class="grow">{t("archived.notice")}</span>
              <form method="post" action={`/l/${state.id}/unarchive`}>
                <button class="btn text small" type="submit">
                  {t("more.unarchive")}
                </button>
              </form>
            </Notice>
          )}
          {body}
        </div>
        {await LedgerDialog({ t, locale, store, state, user: u.id, here, query, typed, qr: (i) => settleQr(store, state, u.id, i) })}
      </Page>,
    );
  }

  /**
   * Appends one event from a dialog's form and goes back to the page the dialog was opened on. A
   * refused one comes back in its dialog, with what was typed and why.
   */
  function dialogAct(c: WebCtx, state: LedgerState, f: FormData, type: string, data: any, to: string) {
    try {
      c.get("store").append(state.id, { id: newId(), type, data }, c.get("user").id);
    } catch (e) {
      const here = ownPage(f, "here", state, "");
      if (here) return refused(c, ledgerPage(c, state, { here, f, err: errMsg(e, tr(c)) }));
      return back(c, ownPage(f, "back", state, to), { err: errMsg(e, tr(c)) });
    }
    return back(c, ownPage(f, "back", state, to));
  }

  // ---- entry form -----------------------------------------------------------------------------------
  app.get("/:id/add", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const ruleId = c.req.query("rule");
    const occurrence = c.req.query("occurrence");
    const rule = ruleId ? state.rules.get(ruleId) : undefined;
    const kind = (["expense", "income", "transfer", "payment"].includes(c.req.query("kind") ?? "") ? c.req.query("kind") : "expense") as Entry["kind"];
    const me = memberOfUser(state, c.get("user").id)!;
    const active = state.members.filter((m) => !m.left);
    const prefill: Partial<Entry> = rule
      ? { ...rule.template, date: isDate(occurrence) ? occurrence : today() }
      : {
          kind,
          date: today(),
          currency: state.currency,
          payers: [{ member: me.id, amount: 0 }],
          split: { mode: "equal", parts: active.map((m) => ({ member: m.id, value: 1 })) },
        };
    return c.html(
      <EntryForm c={c} state={state} entry={prefill} rule={rule && isDate(occurrence) ? { id: rule.id, occurrence } : undefined} />,
    );
  });

  app.get("/:id/e/:eid/edit", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const e = state.entries.get(c.req.param("eid"));
    if (!e || e.voided) return notFound(c);
    return c.html(<EntryForm c={c} state={state} entry={current(e)} entryId={e.id} />);
  });

  app.post("/:id/save", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    const f = await c.req.formData();
    const entryId = String(f.get("entry_id") ?? "");
    const editing = entryId ? state.entries.get(entryId) : undefined;
    const ruleOf = String(f.get("rule") ?? "");
    const occOf = String(f.get("occurrence") ?? "");
    const again = (err: string) =>
      refused(
        c,
        c.html(
          <EntryForm
            c={c}
            state={state}
            entry={editing ? current(editing) : {}}
            entryId={editing?.id}
            rule={ruleOf && isDate(occOf) ? { id: ruleOf, occurrence: occOf } : undefined}
            typed={f}
            err={err}
          />,
        ),
      );
    let parsed: ReturnType<typeof parseEntryForm>;
    try {
      parsed = parseEntryForm(f, state, t);
    } catch (e) {
      return again((e as Error).message);
    }
    try {
      if (entryId) {
        store.append(state.id, { id: String(f.get("event_id") || newId()), type: "entry.revised", data: { id: entryId, ...parsed.entry } }, u.id);
        return c.redirect(`/l/${state.id}/e/${entryId}`, 303);
      }
      // A due entry of a repeating one says which, so it is never added twice.
      const ruleId = String(f.get("rule") ?? "");
      const occ = String(f.get("occurrence") ?? "");
      store.append(
        state.id,
        {
          id: String(f.get("event_id") || newId()),
          type: "entry.created",
          data: { id: newId(), ...parsed.entry, ...(ruleId && isDate(occ) ? { rule: ruleId, occurrence: occ } : {}) },
        },
        u.id,
      );
      return c.redirect(`/l/${state.id}`, 303);
    } catch (e) {
      return again(errMsg(e, tr(c)));
    }
  });

  // ---- one entry ------------------------------------------------------------------------------------
  app.get("/:id/e/:eid", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const e = state.entries.get(c.req.param("eid"));
    if (!e) return notFound(c);
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const v = current(e);
    const effects = eff(state, e);
    const cat = categoryLabel(state, v.category, locale);
    const ro = state.archived;
    const me = memberOfUser(state, c.get("user").id)!;
    const mine = e.voided ? 0 : (effects.get(me.id) ?? 0);
    const by = (id: string) => (id === "system" ? "SplitIter" : (store.user(id)?.name ?? "?"));
    const names = (ids: string[]) => ids.map((id) => memberName(store, state, id)).join(", ");
    const first = e.versions[0];
    // A repayment its receiver didn't get stays deleted; it is paid again instead.
    const actions = ro || e.notReceived ? null : e.voided ? (
      <form method="post" action={`/l/${state.id}/e/${e.id}/restore`}>
        <button class="icon-btn" type="submit" aria-label={t("restore")} title={t("restore")}>
          <Icon d={icons.restoreFromTrash} />
        </button>
      </form>
    ) : (
      <>
        <a class="icon-btn" href={`/l/${state.id}/e/${e.id}/edit`} aria-label={t("edit")} title={t("edit")}>
          <Icon d={icons.edit} />
        </a>
        <a class="icon-btn delete-entry" href={openHref(c.req.url, "delete")} aria-label={t("delete")} title={t("delete")}>
          <Icon d={icons.delete} />
        </a>
      </>
    );
    return c.html(
      <Page {...base(c)} title={entryTitle(store, state, e, locale)} large nav="home" back={`/l/${state.id}`} ledger={state.id} actions={actions}>
        <Flash c={c} />
        <HeroCard tone={e.voided ? "zero" : "tertiary"} class="entry-hero" deco="cookie9sided">
          <span class="entry-meta">
            <EntryBadge state={state} entry={v} locale={locale} size={56} voided={e.voided} />
            <span class="entry-meta-text">
              <span class="entry-kind">{t("kind." + v.kind)}</span>
              <span class="t-body-m">{mediumDate(v.date, locale)}</span>
            </span>
          </span>
          <span class={e.voided ? "hero-amount voided" : "hero-amount"}>{format(v.amount, v.currency, locale)}</span>
          {v.currency !== state.currency && (
            <span class="t-body-m">{t("entry.convertedat", { amount: format(eff2total(state, e), state.currency, locale), rate: v.rate ?? "" })}</span>
          )}
          <span class="t-body-l entry-payers">
            {v.payers.map((p) => t("entry.payer", { name: memberName(store, state, p.member), amount: format(p.amount, v.currency, locale) })).join(", ")}
          </span>
          {v.split.parts.length > 0 && v.kind !== "transfer" && v.kind !== "payment" && (
            <span class="t-body-m">
              {t("entry.splitbetween", {
                // Shares and exact amounts say what each person carries, as entered.
                names: v.split.parts
                  .map((p) => {
                    const n = memberName(store, state, p.member);
                    if (v.split.mode === "shares") return p.value === 1 ? n : `${n} ×${p.value}`;
                    if (v.split.mode === "exact") return `${n} ${format(p.value, v.currency, locale)}`;
                    return n;
                  })
                  .join(", "),
              })}
            </span>
          )}
          <span class="hero-chips entry-chips">
            {cat && (
              <HeroChip>
                {cat.emoji} {cat.name}
              </HeroChip>
            )}
            {e.notReceived ? (
              <HeroChip>{t("pay.notreceived")}</HeroChip>
            ) : e.voided ? (
              <HeroChip>{t("entry.deleted")}</HeroChip>
            ) : e.waiting ? (
              <HeroChip>{t("pay.waiting", { name: memberName(store, state, v.split.parts[0]?.member) })}</HeroChip>
            ) : (
              mine !== 0 && <MoneyPill text={t("entry.effectyou", { amount: signedMoney(mine, state.currency, locale) })} amount={mine} />
            )}
          </span>
        </HeroCard>
        {v.note && (
          <section class="card form-card entry-note">
            <h2 class="card-title">{t("entry.note")}</h2>
            <p class="note t-body-l">{v.note}</p>
          </section>
        )}
        {v.photo && (
          <a href={`/api/photos/${v.photo}`} target="_blank" rel="noopener" class="photo" hx-boost="false">
            <img src={`/api/photos/${v.photo}`} alt={t("entry.photo")} loading="lazy" />
          </a>
        )}
        <SectionHeader>{t("entry.effects")}</SectionHeader>
        <div class="list">
          {/* In the order the server lists them, as the app: who paid first, then who shares. */}
          {[...effects.keys()]
            .map((id) => state.members.find((m) => m.id === id)!)
            .map((m) => {
              const a = e.voided ? 0 : effects.get(m.id)!;
              return (
                <div class="list-item one-line effect-row">
                  <Avatar name={memberName(store, state, m.id)} size={40} />
                  <span class="li-main">
                    <span class="li-title">
                      <span class="name">{memberName(store, state, m.id)}</span>
                      {m.id === me.id && <span class="tag-pill">{t("you.cap")}</span>}
                    </span>
                  </span>
                  <MoneyPill text={signedMoney(a, state.currency, locale)} amount={a} />
                </div>
              );
            })}
        </div>
        <SectionHeader>{t("entry.history")}</SectionHeader>
        <ol class="list">
          {[...e.versions].reverse().map((ver) => (
            <li class="list-item version">
              <Badge shape="pill" tone="secondary" size={40}>
                v{ver.version}
              </Badge>
              <span class="li-main">
                <span class="li-title">{t("entry.versionof", { n: ver.version, name: by(ver.by) })}</span>
                <span class="li-sub">{mediumDateTime(ver.at, locale)}</span>
                <span class="li-sub">{[ver.title, format(ver.amount, ver.currency, locale), mediumDate(ver.date, locale)].filter(Boolean).join(" · ")}</span>
                <span class="li-sub">
                  {names(ver.payers.map((p) => p.member))} → {names(ver.split.parts.map((p) => p.member))}
                </span>
              </span>
            </li>
          ))}
        </ol>
        {first && <p class="created-by">{t("entry.createdby", { name: by(first.by), time: mediumDateTime(first.at, locale) })}</p>}
        {!ro && !e.voided && c.req.query("dialog") === "delete" && <DeleteEntryDialog t={t} here={c.req.url} ledger={state.id} entry={e.id} />}
      </Page>,
    );
  });

  app.post("/:id/e/:eid/void", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return act(c, state, "entry.voided", { id: c.req.param("eid") }, `/l/${state.id}/e/${c.req.param("eid")}`);
  });

  app.post("/:id/e/:eid/restore", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return act(c, state, "entry.restored", { id: c.req.param("eid") }, `/l/${state.id}/e/${c.req.param("eid")}`);
  });

  // ---- settle, due, rules -----------------------------------------------------------------------------
  app.post("/:id/settle", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const from = String(f.get("from"));
    const to = String(f.get("to"));
    const amount = Number(f.get("amount"));
    return act(
      c,
      state,
      "entry.created",
      {
        id: newId(),
        kind: "payment",
        title: "",
        date: today(),
        currency: state.currency,
        amount,
        rate: null,
        payers: [{ member: from, amount }],
        split: { mode: "exact", parts: [{ member: to, value: amount }] },
        category: null,
        note: null,
        photo: null,
      },
      ownPage(f, "back", state, `/l/${state.id}?tab=balances`),
    );
  });

  // ---- paying back: each comes from a card or dialog on the balances tab and goes back there ------
  const balancesOf = (state: LedgerState) => `/l/${state.id}?tab=balances`;

  app.post("/:id/pay/ask", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const amount = parseAmount(String(f.get("amount") ?? ""), state.currency);
    const link = String(f.get("link") ?? "").trim();
    const data = { id: newId(), from: String(f.get("from") ?? ""), amount: amount ?? 0, link: link || null };
    if (amount === null || amount <= 0) {
      const here = ownPage(f, "here", state, "");
      if (here) return refused(c, ledgerPage(c, state, { here, f, err: tr(c)("pay.amount.invalid") }));
    }
    return dialogAct(c, state, f, "payment.requested", data, balancesOf(state));
  });

  app.post("/:id/pay/link", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return dialogAct(c, state, f, "payment.link_set", { id: String(f.get("request") ?? ""), link: String(f.get("link") ?? "").trim() }, balancesOf(state));
  });

  app.post("/:id/pay/cancel", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return dialogAct(c, state, f, "payment.cancelled", { id: String(f.get("request") ?? "") }, balancesOf(state));
  });

  // "I paid" by the payer (it waits) or "Received" by the asker (it counts at once): a repayment
  // of the request's whole amount.
  app.post("/:id/pay/paid", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const r = state.requests.get(String(f.get("request") ?? ""));
    if (!r) return back(c, ownPage(f, "back", state, balancesOf(state)), { err: tr(c)("error.notfound") });
    const data = {
      id: newId(),
      request: r.id,
      kind: "payment",
      title: "",
      date: today(),
      currency: state.currency,
      amount: r.amount,
      rate: null,
      payers: [{ member: r.from, amount: r.amount }],
      split: { mode: "exact", parts: [{ member: r.to, value: r.amount }] },
      category: null,
      note: null,
      photo: null,
    };
    return dialogAct(c, state, f, "entry.created", data, balancesOf(state));
  });

  app.post("/:id/pay/received", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return dialogAct(c, state, f, "settlement.confirmed", { id: String(f.get("entry") ?? "") }, balancesOf(state));
  });

  app.post("/:id/pay/notreceived", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const message = String(f.get("message") ?? "").trim();
    return dialogAct(c, state, f, "settlement.disputed", { id: String(f.get("entry") ?? ""), message: message || null }, balancesOf(state));
  });

  // "Add it" on a due card adds the rule's entry for that day at once, as the app does.
  app.post("/:id/due/add", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const to = ownPage(f, "back", state, `/l/${state.id}`);
    const rule = state.rules.get(String(f.get("rule") ?? ""));
    const occurrence = String(f.get("occurrence") ?? "");
    if (!rule || !isDate(occurrence)) return back(c, to, { err: tr(c)("error.notfound") });
    return act(c, state, "entry.created", { id: newId(), ...rule.template, date: occurrence, rule: rule.id, occurrence }, to);
  });

  app.post("/:id/due/skip", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return act(c, state, "rule.skipped", { id: String(f.get("rule")), occurrence: String(f.get("occurrence")) }, ownPage(f, "back", state, `/l/${state.id}`));
  });

  app.post("/:id/rules/:rid/stop", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return act(c, state, "rule.stopped", { id: c.req.param("rid") }, `/l/${state.id}?tab=recurring`);
  });

  // A repeating entry on its own, as the app makes them: the entry form with a schedule and no entry.
  app.get("/:id/rules/new", (c) => {
    const state = ledgerOr404(c);
    if (!state || state.archived) return notFound(c);
    const me = memberOfUser(state, c.get("user").id)!;
    const active = state.members.filter((m) => !m.left);
    const prefill: Partial<Entry> = {
      kind: "expense",
      date: today(),
      currency: state.currency,
      payers: [{ member: me.id, amount: 0 }],
      split: { mode: "equal", parts: active.map((m) => ({ member: m.id, value: 1 })) },
    };
    return c.html(<EntryForm c={c} state={state} entry={prefill} schedule={{ id: null, mode: "confirm", every: "month", interval: 1, end: null }} />);
  });

  app.get("/:id/rules/:rid/edit", (c) => {
    const state = ledgerOr404(c);
    if (!state || state.archived) return notFound(c);
    const r = state.rules.get(c.req.param("rid"));
    if (!r || r.stopped) return notFound(c);
    return c.html(
      <EntryForm
        c={c}
        state={state}
        entry={{ ...r.template, date: r.start }}
        schedule={{ id: r.id, mode: r.mode, every: r.every, interval: r.interval, end: r.end }}
      />,
    );
  });

  app.post("/:id/rules/save", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const t = tr(c);
    const store = c.get("store");
    const u = c.get("user");
    const f = await c.req.formData();
    const ruleId = String(f.get("rule_id") ?? "");
    const again = (err: string) =>
      refused(
        c,
        c.html(
          <EntryForm
            c={c}
            state={state}
            entry={{}}
            schedule={{ id: ruleId || null, mode: "confirm", every: "month", interval: 1, end: null }}
            typed={f}
            err={err}
          />,
        ),
      );
    let parsed: ReturnType<typeof parseEntryForm>;
    try {
      parsed = parseEntryForm(f, state, t);
      if (!parsed.repeat) throw new Error(t("rule.every.need"));
    } catch (e) {
      return again((e as Error).message);
    }
    try {
      const { date, rule: _r, occurrence: _o, ...template } = parsed.entry;
      store.append(
        state.id,
        {
          id: String(f.get("event_id") || newId()),
          type: ruleId ? "rule.updated" : "rule.created",
          data: { id: ruleId || newId(), ...parsed.repeat, start: date, template },
        },
        u.id,
      );
    } catch (e) {
      return again(errMsg(e, tr(c)));
    }
    return c.redirect(`/l/${state.id}?tab=recurring`, 303);
  });

  // ---- members, categories, settings ------------------------------------------------------------------
  // These come from the app's dialogs, sheets and menus; each goes back to the page it was opened on.
  app.post("/:id/members", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const store = c.get("store");
    const to = `/l/${state.id}?tab=members`;
    const o = store.user(String(f.get("user") ?? ""));
    if (!o) return back(c, ownPage(f, "back", state, to));
    const existing = memberOfUser(state, o.id);
    if (existing?.left) return dialogAct(c, state, f, "member.rejoined", { id: existing.id }, to);
    return dialogAct(c, state, f, "member.added", { id: newId(), name: o.name, user: o.id }, to);
  });

  app.post("/:id/members/:mid", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const mid = c.req.param("mid");
    const to = `/l/${state.id}?tab=members`;
    switch (String(f.get("action"))) {
      case "leave":
        return dialogAct(c, state, f, "member.left", { id: mid }, to);
      case "rejoin":
        return dialogAct(c, state, f, "member.rejoined", { id: mid }, to);
    }
    return back(c, ownPage(f, "back", state, to));
  });

  app.post("/:id/categories", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const data = { id: newId(), name: String(f.get("name") ?? "").trim(), emoji: String(f.get("emoji") ?? "").trim() || "🏷️" };
    return dialogAct(c, state, f, "category.added", data, `/l/${state.id}?dialog=categories`);
  });

  // A category of the ledger's own: a new name and emoji, or gone for new entries.
  app.post("/:id/categories/:cid", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const cid = c.req.param("cid");
    const to = `/l/${state.id}?dialog=categories`;
    if (f.get("action") === "remove") return dialogAct(c, state, f, "category.removed", { id: cid }, to);
    const data = { id: cid, name: String(f.get("name") ?? "").trim(), emoji: String(f.get("emoji") ?? "").trim() || "🏷️" };
    return dialogAct(c, state, f, "category.updated", data, to);
  });

  // Deleting the ledger takes everyone: ask, agree, keep it, or cancel your own request. The last
  // agreement deletes it, and the page then leads home.
  app.post("/:id/delete", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const action = String(f.get("action") ?? "");
    const type =
      action === "ask" ? "ledger.delete_requested" : action === "agree" ? "ledger.delete_confirmed" : action === "keep" ? "ledger.delete_declined" : action === "cancel" ? "ledger.delete_cancelled" : null;
    const to = `/l/${state.id}`;
    if (!type) return back(c, to);
    const request = action === "ask" ? newId() : String(f.get("request") ?? "");
    try {
      c.get("store").append(state.id, { id: newId(), type, data: { id: request } }, c.get("user").id);
    } catch (e) {
      return back(c, ownPage(f, "back", state, to), { err: errMsg(e, tr(c)) });
    }
    if (state.deleted) return back(c, "/", { ok: tr(c)("delete.done") });
    return back(c, ownPage(f, "back", state, to));
  });

  app.post("/:id/rename", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return dialogAct(c, state, f, "ledger.updated", { name: String(f.get("name") ?? "").trim() }, `/l/${state.id}`);
  });

  app.post("/:id/archive", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return dialogAct(c, state, await c.req.formData(), "ledger.archived", {}, `/l/${state.id}`);
  });

  app.post("/:id/unarchive", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return dialogAct(c, state, await c.req.formData(), "ledger.unarchived", {}, `/l/${state.id}`);
  });

  // ---- rate lookup for the form (JSON, cookie auth) ------------------------------------------------------
  app.get("/:id/rate", (c) => {
    const state = ledgerOr404(c);
    if (!state) return c.json({}, 404);
    const from = c.req.query("from") ?? "";
    const date = c.req.query("date") ?? today();
    if (!isCurrency(from) || !isDate(date)) return c.json({}, 400);
    const r = rateFor(c.get("store"), from, state.currency, date);
    return r ? c.json(r) : c.json({}, 404);
  });

  return app;
}

// ---------------------------------------------------------------------------------------------------
// Helpers

/**
 * The open request to delete the ledger, on every tab, as the app's DeleteRequestCard: who asked,
 * how many agreed and who is still to answer, and this person's answer. Agreeing asks first, with
 * the open balances; keeping it and cancelling go at once.
 */
function DeleteRequestCard({ c, state, here }: { c: WebCtx; state: LedgerState; here: string }) {
  const t = tr(c);
  const store = c.get("store");
  const r = state.deleteRequest!;
  const u = c.get("user").id;
  const voters = state.members.filter((m) => m.user && !m.left && store.ctx().userActive(m.user));
  const agreed = voters.filter((m) => r.agreed.has(m.user!));
  const waiting = voters.filter((m) => !r.agreed.has(m.user!));
  const asker = memberOfUser(state, r.by);
  const mine = r.by === u;
  const answer = (action: string, label: string, cls: string) => (
    <form method="post" action={`/l/${state.id}/delete`}>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="request" value={r.id} />
      <input type="hidden" name="back" value={pathOf(here)} />
      <button class={cls} type="submit" data-delete={action}>
        {label}
      </button>
    </form>
  );
  return (
    <div class="delete-card" role="status" id="delete-request">
      <div class="delete-card-head">
        <Icon d={icons.delete} />
        <span class="delete-card-text">
          <span class="delete-card-title">{mine ? t("delete.banner.you") : t("delete.banner.other", { name: asker ? memberName(store, state, asker.id) : "?" })}</span>
          <span class="delete-card-sub">
            {t("delete.banner.count", {
              n: agreed.length,
              total: voters.length,
              names: listNames(
                waiting.map((m) => memberName(store, state, m.id)),
                c.get("locale"),
              ),
            })}
          </span>
        </span>
        <HintButton t={t} here={here} hint="delete" class="on-card" />
      </div>
      <div class="delete-card-actions">
        {mine
          ? answer("cancel", t("delete.cancel"), "btn text")
          : r.agreed.has(u)
            ? answer("keep", t("delete.keep"), "btn text")
            : (
                <>
                  {answer("keep", t("delete.keep"), "btn text")}
                  <a class="btn filled danger" href={openHref(here, "delete-agree")} data-delete="agree">
                    {t("delete.agree")}
                  </a>
                </>
              )}
      </div>
    </div>
  );
}

/** A card under "Paying back": a request still open, or a repayment that waits for its receiver. */
type PayCardItem = { kind: "open"; request: PayRequest } | { kind: "waiting"; entry: EntryState };

/**
 * The cards for the person reading, as the app's payCards: open requests they asked or must pay,
 * oldest first, then repayments that wait for them or that they are waiting on.
 */
function payCards(state: LedgerState, me: string): PayCardItem[] {
  const open = [...state.requests.values()]
    .filter((r) => requestStatus(state, r) === "open" && (r.from === me || r.to === me))
    .sort((a, b) => (a.at < b.at ? -1 : 1))
    .map((request) => ({ kind: "open" as const, request }));
  const waiting = sortedEntries(state)
    .filter((e) => {
      const v = current(e);
      return e.waiting && !e.voided && v.kind === "payment" && (v.payers[0]?.member === me || v.split.parts[0]?.member === me);
    })
    .map((entry) => ({ kind: "waiting" as const, entry }));
  return [...open, ...waiting];
}

/** A link this old may have expired: a Tikkie lasts 14 days. */
const LINK_DAYS = 14;

/** A known site's letter on its own colour, as the app's SiteBadge; a warning sign for any other. */
const SITE_BADGES: Record<string, [string, string]> = {
  tikkie: ["T", "#4b3fce"],
  rabobank: ["R", "#000099"],
  ing: ["I", "#cc4e00"],
  abnamro: ["A", "#00716b"],
  bunq: ["b", "#1f6fb2"],
  revolut: ["R", "#191c1f"],
  ideal: ["i", "#cc0066"],
};

function SiteBadge({ site }: { site: { key: string } | null }) {
  const b = site ? SITE_BADGES[site.key] : undefined;
  return b ? (
    <span class="site-badge" style={`background:${b[1]}`} aria-hidden="true">
      {b[0]}
    </span>
  ) : (
    <span class="site-badge unknown" aria-hidden="true">
      <Icon d={icons.warningAmber} size={20} />
    </span>
  );
}

/** One request or waiting repayment, for the person reading it, as the app's PayCardView. */
function PayCard({ x, card }: { x: TabCtx; card: PayCardItem }) {
  const { c, state, t, locale, me, ro } = x;
  const store = c.get("store");
  const here = c.req.url;
  const name = (mid: string | undefined) => (mid ? memberName(store, state, mid) : "?");
  const head = (avatar: string, title: string, sub: string, amount: string, hint?: "waiting") => (
    <div class="pay-head">
      <Avatar name={avatar} size={40} />
      <span class="pay-head-text">
        {hint ? (
          <span class="pay-title-row">
            <span class="pay-title">{title}</span>
            <HintButton t={t} here={here} hint={hint} class="compact" />
          </span>
        ) : (
          <span class="pay-title">{title}</span>
        )}
        <span class="pay-sub">{sub}</span>
      </span>
      <span class="pay-amount">{amount}</span>
    </div>
  );
  const note = (text: string, message: string | null, cls: string) => (
    <div class={`pay-note ${cls}`} role="note">
      <Icon d={icons.errorOutline} size={20} />
      <span>
        <strong>{text}</strong>
        {message && <span class="pay-message">"{message}"</span>}
      </span>
    </div>
  );
  if (card.kind === "open") {
    const r = card.request;
    const asker = r.to === me;
    const site = paySite(r.link);
    const old = r.linkAt !== null && (Date.now() - Date.parse(r.linkAt)) / 86_400_000 >= LINK_DAYS;
    const iban = (() => {
      const m = state.members.find((y) => y.id === r.to);
      return m?.user ? (store.user(m.user)?.iban ?? null) : null;
    })();
    // What the open requests ask together, against what is owed now (nothing, without a suggestion).
    const pair = settle(state).find((y) => y.from === r.from && y.to === r.to);
    const over = asker && requestedSum(state, r.from, r.to) > (pair?.amount ?? 0);
    const added = r.linkAt ? t(old ? "pay.link.old" : "pay.link.added", { date: mediumDate(r.linkAt, locale) }) : "";
    return (
      <section class="pay-card" data-pay={r.id}>
        {head(
          name(asker ? r.from : r.to),
          asker ? t("pay.asked", { name: name(r.from) }) : t("pay.asks", { name: name(r.to) }),
          t("pay.asked.on", { date: mediumDate(r.at, locale) }),
          format(r.amount, state.currency, locale),
        )}
        {over && note(t("pay.ask.over", { name: name(r.from) }), null, "pay-over")}
        {r.notReceived &&
          note(asker ? t("pay.notreceived.mine") : t("pay.notreceived.note", { name: name(r.to) }), r.notReceived.message, "pay-not")}
        {r.link && (
          <div class="pay-site">
            <SiteBadge site={site} />
            <span class="pay-site-text">
              {site ? <span class="pay-site-name">{site.name}</span> : <span class="pay-site-name unknown">{t("pay.link.unknown")}</span>}
              {/* An unknown site shows where the link goes, to check before paying. */}
              <span class={old ? "pay-site-sub old" : "pay-site-sub"}>{site ? added : `${new URL(r.link).hostname} · ${added}`}</span>
            </span>
          </div>
        )}
        {!asker && <span class="pay-iban">{iban ? `${t("settle.iban", { name: name(r.to) })}: ${prettyIban(iban)}` : t("settle.noiban", { name: name(r.to) })}</span>}
        {!ro && (
          <div class="settle-actions">
            {asker ? (
              <>
                <a class="btn filled pay-got" href={openHref(here, "gotit", { r: r.id })}>
                  <Icon d={icons.check} size={18} />
                  {t("pay.received")}
                </a>
                <a class="btn tonal pay-link" href={openHref(here, "link", { r: r.id })}>
                  <Icon d={icons.link} size={18} />
                  {t(r.link ? "pay.link.change" : "pay.link.add")}
                </a>
                <a class="btn text pay-cancel" href={openHref(here, "cancelreq", { r: r.id })}>
                  {t("pay.cancel")}
                </a>
              </>
            ) : (
              <>
                {/* The link itself, never through a redirect, so the bank's own app opens it. */}
                {r.link && (
                  <a class="btn filled pay-open" href={r.link} target="_blank" rel="noopener noreferrer" hx-boost="false">
                    <Icon d={icons.openInNew} size={18} />
                    {t("pay.pay")}
                  </a>
                )}
                <a class={r.link ? "btn tonal pay-ipaid" : "btn filled pay-ipaid"} href={openHref(here, "ipaid", { r: r.id })}>
                  <Icon d={icons.check} size={18} />
                  {t("pay.ipaid")}
                </a>
                {iban && (
                  <button class="btn tonal" type="button" data-copy={iban} data-copied={t("iban.copied")}>
                    <Icon d={icons.contentCopy} size={18} />
                    {t("settle.copyiban")}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </section>
    );
  }
  const e = card.entry;
  const v = current(e);
  const payer = v.payers[0]?.member;
  const receiver = v.split.parts[0]?.member;
  const mine = receiver === me;
  return (
    <section class="pay-card" data-pay={e.id}>
      {head(
        name(mine ? payer : receiver),
        mine ? t("pay.check", { name: name(payer) }) : t("pay.waiting", { name: name(receiver) }),
        mine ? t("pay.check.sub") : t("pay.waiting.sub", { name: name(receiver) }),
        format(v.amount, v.currency, locale),
        "waiting",
      )}
      {mine && !ro && (
        <div class="settle-actions">
          <form method="post" action={`/l/${state.id}/pay/received`}>
            <input type="hidden" name="entry" value={e.id} />
            <input type="hidden" name="back" value={pathOf(here)} />
            <button class="btn filled pay-received" type="submit">
              <Icon d={icons.check} size={18} />
              {t("pay.received")}
            </button>
          </form>
          <a class="btn tonal pay-notreceived" href={openHref(here, "notreceived", { e: e.id })}>
            <Icon d={icons.close} size={18} />
            {t("pay.notreceived")}
          </a>
        </div>
      )}
    </section>
  );
}

function eff(state: LedgerState, e: EntryState) {
  return entryEffects(state, current(e));
}
function eff2total(state: LedgerState, e: EntryState) {
  return converted(state, current(e));
}

// ---------------------------------------------------------------------------------------------------
// The ledger's tabs, each a copy of the app's (LedgerTabs.kt, StatsTab.kt, MembersAndRules.kt)

interface TabCtx {
  c: WebCtx;
  state: LedgerState;
  t: T;
  locale: Locale;
  /** The signed-in user's member id. */
  me: string;
  bal: Map<string, number>;
  ro: boolean;
}

/** What the line under an entry says, as the app's payerLine: who paid, who received, or from whom to whom. */
function payerLine(x: TabCtx, e: EntryState): string {
  const { c, state, t } = x;
  const store = c.get("store");
  const v = current(e);
  if (e.notReceived) return t("pay.notreceived");
  if (e.voided) return t("entry.deleted");
  if (e.waiting) return t("pay.waiting", { name: memberName(store, state, v.split.parts[0]?.member) });
  // An untitled payment or loan already reads "Anna to Bob"; say what kind it is instead.
  if (!v.title && (v.kind === "payment" || v.kind === "transfer")) return t("kind." + v.kind);
  const names = v.payers.map((p) => memberName(store, state, p.member)).join(", ");
  if (v.kind === "transfer" || v.kind === "payment") return t("entry.fromto", { from: names, to: memberName(store, state, v.split.parts[0]?.member) });
  if (v.kind === "income") return t("entry.received", { name: names });
  return t("entry.paidby", { name: names });
}

function EntriesTab(x: TabCtx) {
  const { c, state, t, locale, me, ro } = x;
  const store = c.get("store");
  const due = ro ? [] : dueList(state);
  const entries = sortedEntries(state);
  const days: { date: string; items: EntryState[] }[] = [];
  for (const e of entries) {
    const d = current(e).date;
    if (days.at(-1)?.date !== d) days.push({ date: d, items: [] });
    days.at(-1)!.items.push(e);
  }
  return (
    <>
      {due.map((d) => (
        <DueCard x={x} d={d} />
      ))}
      {entries.length === 0 && (
        <Empty
          icon={icons.receiptLong}
          title={t("entries.empty.title")}
          text={t("entries.empty")}
          action={ro ? undefined : { href: `/l/${state.id}/add`, label: t("ledger.addexpense"), id: "empty-add" }}
        />
      )}
      {days.map((day) => (
        <section class="day">
          <h3 class="date-head">{dateLabel(day.date, locale, t)}</h3>
          <div class="list">
            {day.items.map((e) => {
              const v = current(e);
              const mine = e.voided ? 0 : (eff(state, e).get(me) ?? 0);
              return (
                <a class={e.voided ? "list-item entry voided" : "list-item entry"} href={`/l/${state.id}/e/${e.id}`}>
                  <EntryBadge state={state} entry={v} locale={locale} voided={e.voided} />
                  <span class="li-main">
                    <span class="li-title">{entryTitle(store, state, e, locale)}</span>
                    <span class="li-sub">{payerLine(x, e)}</span>
                  </span>
                  <span class="li-end">
                    <span class="li-amount">{format(v.amount, v.currency, locale)}</span>
                    {/* A repayment that waits counts in no balance yet. */}
                    {!e.voided &&
                      (e.waiting ? (
                        <TagPill>{t("pay.waiting.tag")}</TagPill>
                      ) : mine === 0 ? (
                        <span class="not-involved">{t("entry.notinvolved")}</span>
                      ) : (
                        <MoneyPill small text={signedMoney(mine, state.currency, locale)} amount={mine} />
                      ))}
                  </span>
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}

async function BalancesTab(x: TabCtx) {
  const { c, state, t, locale, me, bal, ro } = x;
  const store = c.get("store");
  const transfers = settle(state);
  const ibanOf = (mid: string) => {
    const m = state.members.find((y) => y.id === mid)!;
    return m.user ? (store.user(m.user)?.iban ?? null) : null;
  };
  // Who can be paid with a QR code: a receiver with an IBAN, in a ledger in euros.
  const qrs = transfers.map((y) => !!ibanOf(y.to) && state.currency === "EUR");
  // Said once below the cards: who can't get a QR code. Guests have no profile, so they don't count.
  const noIban = [...new Set(transfers.map((y) => y.to))].filter((mid) => {
    const m = state.members.find((y) => y.id === mid)!;
    return m.user && !ibanOf(mid);
  });
  const othersNoIban = noIban.filter((mid) => mid !== me).map((mid) => memberName(store, state, mid));
  const shown = state.members.filter((m) => !m.left || (bal.get(m.id) ?? 0) !== 0);
  const cards = payCards(state, me);
  return (
    <>
      {cards.length > 0 && (
        <>
          <SectionHeader>{t("pay.section")}</SectionHeader>
          {cards.map((card) => (
            <PayCard x={x} card={card} />
          ))}
        </>
      )}
      <SectionHeader end={<HintButton t={t} here={c.req.url} hint="balances" />}>{t("balances.title")}</SectionHeader>
      <div class="list">
        {shown.map((m) => {
          const b = bal.get(m.id) ?? 0;
          const mname = memberName(store, state, m.id);
          return (
            <div class={m.user ? "list-item one-line" : "list-item"}>
              <Avatar name={mname} size={44} />
              <span class="li-main">
                <span class="li-title">
                  <span class="name">{mname}</span>
                  {m.id === me && <span class="tag-pill">{t("you.cap")}</span>}
                </span>
                {!m.user && <span class="li-sub">{t("member.guest")}</span>}
              </span>
              <MoneyPill text={b === 0 ? t("bal.zero") : signedMoney(b, state.currency, locale)} amount={b} />
            </div>
          );
        })}
      </div>
      {/* Everyone even: no "Who pays whom", the empty state says so and offers the next expense. */}
      {transfers.length === 0 ? (
        <Empty
          icon={icons.handshake}
          title={t("balances.even.title")}
          text={t("balances.even")}
          action={ro ? undefined : { href: `/l/${state.id}/add`, label: t("ledger.addexpense"), id: "empty-add" }}
        />
      ) : (
        <>
          <SectionHeader>{t("settle.title")}</SectionHeader>
          <p class="settle-explain">{t("settle.help")}</p>
        </>
      )}
      {transfers.map((y, i) => {
        const text = t("settle.pays", { from: memberName(store, state, y.from), to: memberName(store, state, y.to) });
        const iban = ibanOf(y.to);
        return (
          <section class="settle-card">
            <div class="settle-head">
              <Avatar name={memberName(store, state, y.from)} size={40} />
              <Icon d={icons.arrowForward} size={20} />
              <Avatar name={memberName(store, state, y.to)} size={40} />
              <span class="settle-amount">{format(y.amount, state.currency, locale)}</span>
            </div>
            <span class="settle-line">{text}</span>
            {iban && <span class="settle-iban">{prettyIban(iban)}</span>}
            <div class="settle-actions">
              {/* The person owed asks, or says it came in; the payer says they paid; anyone else
                  marks it, and the receiver confirms. */}
              {!ro && y.to === me && (
                <>
                  <a class="btn filled pay-ask" href={openHref(c.req.url, "ask", { i: String(i) })}>
                    <Icon d={icons.requestQuote} size={18} />
                    {t("pay.ask")}
                  </a>
                  <a class="btn tonal mark-paid" href={openHref(c.req.url, "paid", { i: String(i) })}>
                    <Icon d={icons.check} size={18} />
                    {t("pay.received")}
                  </a>
                </>
              )}
              {!ro && y.to !== me && (
                <a class="btn filled mark-paid" href={openHref(c.req.url, "paid", { i: String(i) })}>
                  <Icon d={icons.check} size={18} />
                  {t(y.from === me ? "pay.ipaid" : "settle.mark")}
                </a>
              )}
              {iban && (
                <button class="btn tonal" type="button" data-copy={iban} data-copied={t("iban.copied")}>
                  <Icon d={icons.contentCopy} size={18} />
                  {t("settle.copyiban")}
                </button>
              )}
              {qrs[i] && (
                <a class="btn tonal icon-only payment-qr" href={openHref(c.req.url, "qr", { i: String(i) })} aria-label={t("settle.qr")} title={t("settle.qr")}>
                  <Icon d={icons.qrCode2} />
                </a>
              )}
            </div>
          </section>
        );
      })}
      {noIban.includes(me) && (
        <p class="info-line">
          <Icon d={icons.info} />
          <span>
            {t("settle.noiban.me")} <a href="/me">{t("settle.noiban.me.go")}</a>
          </span>
        </p>
      )}
      {othersNoIban.length > 0 && (
        <p class="info-line">
          <Icon d={icons.info} />
          <span>{t("settle.noiban.others", { names: listNames(othersNoIban, locale) })}</span>
        </p>
      )}
    </>
  );
}

function StatsTab(x: TabCtx) {
  const { c, state, t, locale } = x;
  const store = c.get("store");
  const range = c.req.query("range");
  const from = c.req.query("from");
  const to = c.req.query("to");
  const day = today();
  // The app's ranges; "Pick dates" opens the date fields for any other range.
  const ranges = [
    { key: "all", label: "stats.range.all", from: "" },
    { key: "year", label: "stats.range.year", from: day.slice(0, 5) + "01-01" },
    { key: "month", label: "stats.range.month", from: day.slice(0, 8) + "01" },
  ];
  const fromNow = isDate(from) ? from : "";
  const toNow = isDate(to) ? to : "";
  const custom = range === "custom" || !!toNow || (!!fromNow && !ranges.some((r) => r.from === fromNow));
  const s = stats(store, state, locale, fromNow || undefined, toNow || undefined);
  const maxCat = Math.max(1, ...s.by_category.map((y) => y.amount));
  const maxMember = Math.max(1, ...s.by_member.map((y) => Math.max(y.paid, y.share)));
  // The range on the total's chip, as the app labels it: "Nov 2, 2026 → …" for picked dates.
  const rangeLabel = custom
    ? `${fromNow ? mediumDate(fromNow, locale) : "…"} → ${toNow ? mediumDate(toNow, locale) : "…"}`
    : t(ranges.find((r) => r.from === fromNow)!.label);
  return (
    <>
      <nav class="segmented stats-range" aria-label={t("tab.stats")}>
        {ranges.map((r) => {
          const active = !custom && fromNow === r.from;
          return (
            <a
              class={active ? "seg active" : "seg"}
              href={`/l/${state.id}?tab=stats${r.from ? `&from=${r.from}` : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <span>{t(r.label)}</span>
            </a>
          );
        })}
        <a class={custom ? "seg active" : "seg"} href={`/l/${state.id}?tab=stats&range=custom`} aria-current={custom ? "page" : undefined}>
          <span>{t("stats.custom")}</span>
        </a>
      </nav>
      {custom && (
        // The app's two date fields; picking a date applies it.
        <form method="get" action={`/l/${state.id}`} class="filters" data-autosubmit>
          <input type="hidden" name="tab" value="stats" />
          <input type="hidden" name="range" value="custom" />
          <DateField name="from" label={t("stats.from")} value={fromNow} locale={locale} t={t} />
          <DateField name="to" label={t("stats.to")} value={toNow} locale={locale} t={t} />
          <button type="submit" hidden>
            {t("stats.apply")}
          </button>
        </form>
      )}
      <HeroCard tone="tertiary" deco="cookie12sided" class="stats-total">
        <span class="hero-label">{t("stats.spent")}</span>
        <span class="stat-amount">{format(s.total, s.currency, locale)}</span>
        <span class="hero-chips">
          <HeroChip icon={icons.dateRange}>{rangeLabel}</HeroChip>
        </span>
      </HeroCard>
      {s.total === 0 ? (
        // Another period may have some; with all time empty, the next step is a first expense.
        <Empty
          icon={icons.barChart}
          title={t("stats.empty.title")}
          text={t("stats.empty")}
          action={
            custom || fromNow
              ? { href: `/l/${state.id}?tab=stats`, label: t("stats.showall"), id: "stats-show-all" }
              : x.ro
                ? undefined
                : { href: `/l/${state.id}/add`, label: t("ledger.addexpense"), id: "empty-add" }
          }
        />
      ) : (
        <>
          <SectionHeader>{t("stats.percategory")}</SectionHeader>
          <div class="list">
            {s.by_category.map((y) => (
              <Row
                class="stat-row"
                lead={
                  <Badge shape="cookie4Sided" tone="secondary" size={44}>
                    {y.emoji || "🏷️"}
                  </Badge>
                }
                title={y.name}
                sub={<StatBar fraction={y.amount / maxCat} tone="primary" />}
                end={<span class="stat-row-amount">{format(y.amount, s.currency, locale)}</span>}
              />
            ))}
          </div>
          <SectionHeader
            end={
              <span class="legend">
                <span class="key primary"></span>
                {t("stats.key.paid")}
                <span class="key tertiary"></span>
                {t("stats.key.share")}
              </span>
            }
          >
            {t("stats.perperson")}
          </SectionHeader>
          <div class="list">
            {s.by_member.map((y) => {
              const name = memberName(store, state, y.member);
              return (
                <Row
                  class="stat-row person"
                  lead={<Avatar name={name} size={44} />}
                  title={name}
                  sub={
                    <>
                      <StatBar fraction={y.paid / maxMember} tone="primary" label={t("stats.paid.amount", { amount: format(y.paid, s.currency, locale) })} />
                      <StatBar fraction={y.share / maxMember} tone="tertiary" label={t("stats.share.amount", { amount: format(y.share, s.currency, locale) })} />
                    </>
                  }
                />
              );
            })}
          </div>
          {s.by_month.length > 1 && (
            <>
              <SectionHeader>{t("stats.permonth")}</SectionHeader>
              <MonthChart rows={s.by_month} currency={s.currency} locale={locale} t={t} />
            </>
          )}
        </>
      )}
    </>
  );
}

/**
 * The app's DateField: an outlined field that shows the date as the app writes it, with a
 * calendar icon at its end. The browser's own date input lies over it, so a tap opens its picker.
 */
function DateField({ name, label, value, locale, t }: { name: string; label: string; value: string; locale: Locale; t: T }) {
  return (
    <label class={value ? "field date-field" : "field date-field empty"}>
      <span>{label}</span>
      <input type="date" name={name} value={value} aria-label={label} title={t("pick.date")} />
      <span class="date-text" aria-hidden="true">
        {value ? mediumDate(value, locale) : ""}
      </span>
      <Icon d={icons.calendarMonth} />
    </label>
  );
}

/** "Cleaning is due. Add it?" with Add it and Skip, on the entries and recurring tabs (the app's DueCard). */
function DueCard({ x, d }: { x: TabCtx; d: ReturnType<typeof dueList>[number] }) {
  const { state, t, locale } = x;
  return (
    <section class="due-card">
      <Badge shape="cookie6Sided" tone="strong-tertiary">
        <Icon d={icons.repeat} />
      </Badge>
      <div class="due-main">
        <h2 class="due-title">{t("due.question", { title: d.title })}</h2>
        <span class="due-sub">
          {format(d.amount, d.currency, locale)} · {mediumDate(d.occurrence, locale)}
        </span>
        <div class="due-actions">
          <form method="post" action={`/l/${state.id}/due/add`} class="due-add">
            <input type="hidden" name="back" value={pathOf(x.c.req.url)} />
            <input type="hidden" name="rule" value={d.rule} />
            <input type="hidden" name="occurrence" value={d.occurrence} />
            <button class="btn filled" type="submit">
              {t("due.add")}
            </button>
          </form>
          <form method="post" action={`/l/${state.id}/due/skip`} class="due-skip">
            <input type="hidden" name="back" value={pathOf(x.c.req.url)} />
            <input type="hidden" name="rule" value={d.rule} />
            <input type="hidden" name="occurrence" value={d.occurrence} />
            <button class="btn outlined" type="submit">
              {t("skip")}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}

/** "Every month · Asks first", as the app's scheduleText. */
function scheduleText(t: T, r: { every: string; interval: number; mode: string }) {
  const every = t(r.interval === 1 ? `rule.every.${r.every}.one` : `rule.every.${r.every}`, { n: r.interval });
  return `${every} · ${t(r.mode === "auto" ? "rule.adds" : "rule.asks")}`;
}

function RecurringTab(x: TabCtx) {
  const { c, state, t, locale, ro } = x;
  const due = dueList(state);
  const day = today();
  const here = c.req.url;
  const rules = [...state.rules.values()].sort((a, b) => Number(a.stopped) - Number(b.stopped));
  // Nothing repeats yet: one empty state that says what this tab is for, its button the way in.
  if (rules.length === 0 && due.length === 0)
    return (
      <Empty
        icon={icons.repeat}
        title={t("rules.none.title")}
        text={t("rules.none")}
        action={ro ? undefined : { href: `/l/${state.id}/rules/new`, label: t("rules.new"), id: "empty-new-rule" }}
      />
    );
  return (
    <>
      {!ro && <ActionRow icon={icons.eventRepeat} title={t("rules.new")} href={`/l/${state.id}/rules/new`} id="new-rule" />}
      {due.length > 0 && (
        <>
          <SectionHeader>{t("rules.due")}</SectionHeader>
          {ro ? (
            <div class="list">
              {due.map((d) => (
                <Row title={d.title} sub={mediumDate(d.occurrence, locale)} />
              ))}
            </div>
          ) : (
            due.map((d) => <DueCard x={x} d={d} />)
          )}
        </>
      )}
      <SectionHeader>{t("rules.title")}</SectionHeader>
      <div class="list rules-list">
        {rules.map((r) => {
          const next = nextOccurrence(r, day);
          const live = !ro && !r.stopped;
          const title = r.template.title || t("kind.transfer");
          return (
            <Row
              id={`rule-${r.id}`}
              class={r.stopped ? "rule-row stopped" : "rule-row"}
              link={live ? { href: `/l/${state.id}/rules/${r.id}/edit`, label: t("rule.edit") } : undefined}
              lead={<IconBadge icon={icons.repeat} shape="cookie6Sided" tone={r.stopped ? "zero" : "tertiary"} />}
              title={
                <span class="title-pills">
                  <span class="name">{title}</span>
                  {r.stopped && <TagPill tone="zero">{t("rule.stopped")}</TagPill>}
                </span>
              }
              sub={
                <>
                  <span class="sub-line">{scheduleText(t, r)}</span>
                  <span class={r.stopped ? "rule-when" : "rule-when next"}>
                    {r.stopped ? t("rule.stopped") : next ? t("rule.next", { date: mediumDate(next, locale) }) : t("rule.ended")}
                  </span>
                </>
              }
              end={
                <span class="row-end">
                  <span class="rule-amount">{format(r.template.amount, r.template.currency, locale)}</span>
                  {live && (
                    <a class="icon-btn rule-menu" id={`rule-menu-${r.id}`} href={openHref(here, "rule", { rule: r.id })} aria-label={t("ledger.more")} title={t("ledger.more")}>
                      <Icon d={icons.moreVert} />
                    </a>
                  )}
                </span>
              }
            />
          );
        })}
      </div>
    </>
  );
}

function MembersTab(x: TabCtx) {
  const { c, state, t, locale, me, bal, ro } = x;
  const store = c.get("store");
  const isGroup = state.kind === "group";
  const here = c.req.url;
  // Who is in, first; who left, after them.
  const members = [...state.members].sort((a, b) => Number(a.left) - Number(b.left));
  return (
    <>
      {isGroup && !ro && <ActionRow icon={icons.personAdd} title={t("member.add")} href={openHref(here, "add")} id="add-member" />}
      <SectionHeader end={<span class="section-count">{state.members.filter((m) => !m.left).length}</span>}>{t("tab.members")}</SectionHeader>
      <div class="list members-list">
        {members.map((m) => {
          const b = bal.get(m.id) ?? 0;
          const mname = memberName(store, state, m.id);
          const canRename = !m.user && !m.left;
          const menu = !ro && (canRename || isGroup || m.left);
          return (
            <Row
              id={`member-${m.id}`}
              class={m.left ? "members-row left" : "members-row"}
              lead={<Avatar name={mname} size={44} tone={m.left ? "zero" : undefined} />}
              title={
                <span class="title-pills">
                  <span class="name">{mname}</span>
                  {m.id === me && <TagPill>{t("you.cap")}</TagPill>}
                  {!m.user && <TagPill tone="tertiary">{t("member.guest")}</TagPill>}
                  {m.left && <TagPill tone="zero">{t("member.left")}</TagPill>}
                </span>
              }
              sub={b > 0 ? t("member.getsback", { amount: format(b, state.currency, locale) }) : b < 0 ? t("member.owes", { amount: format(-b, state.currency, locale) }) : t("member.settled")}
              // The line under the name says what they owe or get back, once; the coloured pills
              // are on Balances.
              end={
                <span class="row-end">
                  {menu && (
                    <a class="icon-btn member-menu" id={`member-menu-${m.id}`} href={openHref(here, "member", { m: m.id })} aria-label={t("ledger.more")} title={t("ledger.more")}>
                      <Icon d={icons.moreVert} />
                    </a>
                  )}
                </span>
              }
            />
          );
        })}
      </div>
      {isGroup && !ro && (
        <p class="info-line">
          <Icon d={icons.info} />
          <span>{t("members.leave.help")}</span>
        </p>
      )}
    </>
  );
}

/** Who did what, newest first, one group per day with the time on each row (the app's ActivityTab). */
function ActivityTab(x: TabCtx) {
  const { c, state, t, locale } = x;
  const store = c.get("store");
  const evs = store.recentEvents(state.id, 200);
  if (evs.length === 0) return <Empty icon={icons.history} title={t("activity.none.title")} text={t("activity.none")} />;
  const days: { date: string; items: typeof evs }[] = [];
  for (const ev of evs) {
    const d = dateOf(ev.at);
    if (days.at(-1)?.date !== d) days.push({ date: d, items: [] });
    days.at(-1)!.items.push(ev);
  }
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale === "nl" ? "nl-NL" : "en-US", { hour: "numeric", minute: "2-digit" });
  return (
    <>
      {days.map((day) => (
        <section class="day">
          <h3 class="date-head">{dateLabel(day.date, locale, t)}</h3>
          <ol class="list activity">
            {day.items.map((ev) => {
              const author = ev.user === "system" ? "SplitIter" : (store.user(ev.user)?.name ?? "?");
              return (
                <li class="list-item">
                  <Avatar name={author} size={40} />
                  <span class="li-main">
                    <span class="li-title plain wrap">{describe(store, state, ev, locale)}</span>
                    <span class="li-sub">{time(ev.at)}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </>
  );
}

function EntryForm({
  c,
  state,
  entry,
  entryId,
  rule,
  schedule,
  typed,
  err,
}: {
  c: WebCtx;
  state: LedgerState;
  entry: Partial<Entry>;
  entryId?: string;
  rule?: { id: string; occurrence: string };
  /** Edits a repeating entry instead: its schedule, and `id` null for a new one. */
  schedule?: { id: string | null; mode: "auto" | "confirm"; every: "week" | "month" | "year"; interval: number; end: string | null };
  /** A refused save: the form comes back as it was sent, with `err` saying why. */
  typed?: FormData;
  err?: string;
}) {
  const t = tr(c);
  const locale = c.get("locale");
  const store = c.get("store");
  const me = memberOfUser(state, c.get("user").id)!;
  // The form's own address, also when a refused save drew it: its dialogs open from there.
  const L = `/l/${state.id}`;
  const page =
    c.req.method === "GET"
      ? c.req.url
      : schedule
        ? schedule.id
          ? `${L}/rules/${schedule.id}/edit`
          : `${L}/rules/new`
        : entryId
          ? `${L}/e/${entryId}/edit`
          : rule
            ? `${L}/add?rule=${encodeURIComponent(rule.id)}&occurrence=${rule.occurrence}`
            : `${L}/add`;
  const query = (k: string) => (c.req.method === "GET" ? c.req.query(k) : undefined);
  // A field's value: what was typed when the form comes back, else what is stored.
  const tv = (name: string, stored: string) => (typed ? String(typed.get(name) ?? "") : stored);
  const tc = (name: string, value: string, stored: boolean) => (typed ? typed.getAll(name).map(String).includes(value) : stored);
  const kind = (typed ? tv("kind", "") || "expense" : (entry.kind ?? "expense")) as Entry["kind"];
  // The currency picker's choice comes back in the address.
  const asked = query("currency");
  const currency = tv("currency", (isCurrency(asked) ? asked : entry.currency) ?? state.currency) || state.currency;
  const named = new Set([...(entry.payers ?? []).map((p) => p.member), ...(entry.split?.parts ?? []).map((p) => p.member)]);
  const members = state.members.filter((m) => !m.left || named.has(m.id));
  const parts = new Map((entry.split?.parts ?? []).map((p) => [p.member, p.value]));
  const mode = entry.split?.mode ?? "equal";
  const payers = entry.payers ?? [{ member: me.id, amount: 0 }];
  const multi = payers.length > 1;
  const isTransfer = kind === "transfer" || kind === "payment";
  const amountText = entry.amount ? plain(entry.amount, entry.currency ?? currency) : "";
  // A removed category stays only on the entry that has it already.
  const cats = categoryList(state, locale).filter((x) => !x.removed || x.id === (entry.category ?? null));
  const photo = tv("photo", entry.photo ?? "");
  // The title follows the kind, as the app's does ("New loan"); app.js swaps it when the kind changes.
  const kindTitles = Object.fromEntries((["expense", "income", "transfer", "payment"] as const).map((k) => [k, t(`${entryId ? "form.edit" : "form.new"}.${k}`)]));
  const title = schedule ? t(schedule.id ? "rule.edit" : "rule.new") : kindTitles[kind];
  const closeTo = schedule ? `${L}?tab=recurring` : entryId ? `${L}/e/${entryId}` : L;
  const fromM = isTransfer ? payers[0]?.member : me.id;
  // A new transfer starts from the equal split prefill, so only an exact split names the receiver.
  const toM = (isTransfer && entry.split?.mode === "exact" ? entry.split.parts[0]?.member : undefined) ?? members.find((m) => m.id !== me.id)?.id;
  // A repeating entry repeats an expense, income or loan; a payment settles a debt once.
  const KINDS = schedule ? (["expense", "income", "transfer"] as const) : (["expense", "income", "transfer", "payment"] as const);
  const name = (id: string) => memberName(store, state, id);
  const dialog = query("dialog");
  const hint = query("h");
  return (
    <Page {...base(c)} title={title} nav={null} close back={closeTo} ledger={state.id}>
      <Flash c={c} err={err} />
      <form
        method="post"
        action={schedule ? `${L}/rules/save` : `${L}/save`}
        class="entry-form"
        id="entry-form"
        data-ledger={state.id}
        data-ledger-currency={state.currency}
        data-left={t("form.split.left", { amount: "{amount}" })}
        data-over={t("form.split.over", { amount: "{amount}" })}
        data-titles={schedule ? undefined : JSON.stringify(kindTitles)}
        data-photo-failed={t("form.photo.failed")}
        data-locale={locale}
      >
        <input type="hidden" name="event_id" value={newId()} />
        {entryId && <input type="hidden" name="entry_id" value={entryId} />}
        {schedule?.id && <input type="hidden" name="rule_id" value={schedule.id} />}
        {rule && (
          <>
            <input type="hidden" name="rule" value={rule.id} />
            <input type="hidden" name="occurrence" value={rule.occurrence} />
          </>
        )}
        <fieldset class="segmented kinds">
          <legend class="sr-only">{t("form.kind")}</legend>
          {KINDS.map((k) => (
            <label class="seg">
              <input type="radio" name="kind" value={k} checked={tc("kind", k, k === kind)} />
              <span>{t("kind." + k)}</span>
            </label>
          ))}
        </fieldset>

        <div class="card form-card amount-card">
          <label class="amount-field">
            <span class="amount-label">{t("form.amount")}</span>
            <input name="amount" value={tv("amount", amountText)} inputmode="decimal" autocomplete="off" placeholder={locale === "nl" ? "0,00" : "0.00"} />
          </label>
          <input type="hidden" name="currency" value={currency} />
          <CurrencyPill t={t} here={page} value={currency} />
          <label class="field rate-field" hidden={currency === state.currency}>
            <span class="rate-label" data-template={t("form.rate", { from: "{from}", to: state.currency })}>
              {t("form.rate", { from: currency, to: state.currency })}
            </span>
            <input name="rate" value={tv("rate", entry.rate ?? "")} inputmode="decimal" autocomplete="off" />
            <small class="supporting rate-help" data-template={t("form.rate.help", { from: "{from}", to: state.currency })}>
              {t("form.rate.help", { from: currency, to: state.currency })}
            </small>
          </label>
        </div>

        <div class="card form-card">
          <label class="field">
            <span>
              <span class="only-shared">{t("form.title")}</span>
              <span class="only-transfer">{t("form.title.optional")}</span>
            </span>
            <input name="title" value={tv("title", entry.title ?? "")} maxlength={200} />
          </label>
          <DateField name="date" label={schedule ? t("rule.start") : t("form.date")} value={tv("date", entry.date ?? today())} locale={locale} t={t} />
        </div>

        <fieldset class="card form-card only-transfer">
          <legend class="card-title">{t("form.from")}</legend>
          <div class="toggles">
            {members.map((m) => (
              <AvatarToggle name={name(m.id)} label={name(m.id)} input="radio" field="from" value={m.id} checked={tc("from", m.id, m.id === fromM)} />
            ))}
          </div>
        </fieldset>
        <fieldset class="card form-card only-transfer">
          <legend class="card-title">{t("form.to")}</legend>
          <div class="toggles">
            {members.map((m) => (
              <AvatarToggle name={name(m.id)} label={name(m.id)} input="radio" field="to" value={m.id} checked={tc("to", m.id, m.id === toM)} />
            ))}
          </div>
        </fieldset>

        <fieldset class="card form-card only-shared payers">
          <legend class="card-title">
            <span class="label-expense">{t("form.paidby")}</span>
            <span class="label-income">{t("form.receivedby")}</span>
          </legend>
          <div class="toggles">
            {members.map((m) => (
              <AvatarToggle name={name(m.id)} label={name(m.id)} input="checkbox" field="payer" value={m.id} checked={tc("payer", m.id, payers.some((p) => p.member === m.id))} />
            ))}
          </div>
          {/* Two or more payers: how much each paid. */}
          <div class="payer-multi">
            {members.map((m) => {
              const p = payers.find((x) => x.member === m.id);
              return (
                <label class="field" data-payer={m.id}>
                  <span>{t("form.amountof", { name: name(m.id) })}</span>
                  <input name={`pay_${m.id}`} value={tv(`pay_${m.id}`, p && multi ? plain(p.amount, currency) : "")} inputmode="decimal" />
                </label>
              );
            })}
            <small class="supporting left-line payer-left" hidden></small>
          </div>
        </fieldset>

        <fieldset class="card form-card only-shared split">
          <legend class="card-title with-hint">
            {t("form.split")}
            <HintButton t={t} here={page} hint="split" class="compact" />
          </legend>
          <div class="segmented">
            {(["equal", "shares", "exact"] as const).map((x) => (
              <label class="seg">
                <input type="radio" name="split_mode" value={x} checked={tc("split_mode", x, x === mode)} />
                <span>{t("form.split." + x)}</span>
              </label>
            ))}
          </div>
          <div class="split-rows">
            {members.map((m) => {
              const inSplit = parts.has(m.id) || (!entryId && !entry.split && !m.left);
              const val = parts.get(m.id);
              return (
                <label class="member-row">
                  <Avatar name={name(m.id)} size={40} />
                  <span class="grow member-name">{name(m.id)}</span>
                  <input name={`share_${m.id}`} value={tv(`share_${m.id}`, String(mode === "shares" && val ? val : 1))} inputmode="numeric" class="num split-shares" aria-label={t("form.split.shares")} />
                  <input name={`exact_${m.id}`} value={tv(`exact_${m.id}`, mode === "exact" && val !== undefined ? plain(val, currency) : "")} inputmode="decimal" class="num split-exact" aria-label={t("form.amount")} />
                  <input type="checkbox" name={`in_${m.id}`} value="1" checked={tc(`in_${m.id}`, "1", inSplit)} aria-label={name(m.id)} />
                </label>
              );
            })}
          </div>
          <small class="supporting left-line split-left" hidden></small>
        </fieldset>

        <div class="card form-card only-shared">
          <span class="field-label">{t("form.category")}</span>
          <div class="chips category-chips" role="radiogroup" aria-label={t("form.category")}>
            {cats.map((x) => (
              <label class="chip filter">
                <input type="radio" name="category" value={x.id} checked={tc("category", x.id, x.id === entry.category)} />
                <Icon d={icons.check} size={18} />
                <span>
                  {x.emoji} {x.name}
                </span>
              </label>
            ))}
            <a class="chip filter new" href={openHref(page, "category")}>
              <Icon d={icons.add} size={18} />
              <span>{t("form.category.new")}</span>
            </a>
          </div>
        </div>

        <div class="card form-card">
          <label class="field">
            <span>{t("form.note")}</span>
            <textarea name="note" rows={2} maxlength={2000}>
              {tv("note", entry.note ?? "")}
            </textarea>
          </label>
          {schedule ? (
            <>
              <span class="field-label with-hint">
                {t("rule.mode")}
                <HintButton t={t} here={page} hint="rule" class="compact" />
              </span>
              <div class="segmented">
                {(["confirm", "auto"] as const).map((x) => (
                  <label class="seg">
                    <input type="radio" name="repeat_mode" value={x} checked={tc("repeat_mode", x, schedule.mode === x)} />
                    <span>{t(x === "confirm" ? "rule.asks" : "rule.adds")}</span>
                  </label>
                ))}
              </div>
              <span class="field-label">{t("rule.every")}</span>
              <div class="every-row">
                <input name="repeat_interval" value={tv("repeat_interval", String(schedule.interval))} inputmode="numeric" class="num every-n" aria-label={t("rule.every")} />
                <div class="segmented">
                  {(["week", "month", "year"] as const).map((x) => (
                    <label class="seg">
                      <input type="radio" name="repeat" value={x} checked={tc("repeat", x, schedule.every === x)} />
                      <span>{t("rule.unit." + x)}</span>
                    </label>
                  ))}
                </div>
              </div>
              <DateField name="repeat_end" label={t("rule.end")} value={tv("repeat_end", schedule.end ?? "")} locale={locale} t={t} />
            </>
          ) : (
            <div class="photo-field">
              <span class="field-label">{t("form.photo.label")}</span>
              <input type="hidden" name="photo" value={photo} />
              <div class="photo-row" hidden={!photo}>
                <div class="photo-preview">{photo && <img src={`/api/photos/${photo}`} alt="" />}</div>
                <button type="button" class="btn text photo-remove">
                  <Icon d={icons.delete} size={20} />
                  {t("form.photo.remove")}
                </button>
              </div>
              <div class="photo-buttons" hidden={!!photo}>
                <label class="btn outlined file-btn">
                  <Icon d={icons.photoLibrary} size={20} />
                  {t("form.photo")}
                  <input type="file" accept="image/*" class="photo-input" hidden />
                </label>
                <label class="btn outlined file-btn">
                  <Icon d={icons.photoCamera} size={20} />
                  {t("form.photo.take")}
                  <input type="file" accept="image/*" capture="environment" class="photo-input" hidden />
                </label>
              </div>
            </div>
          )}
        </div>

        <div class="form-bar">
          <button class="btn filled wide" type="submit">
            <Icon d={icons.check} size={24} />
            {t("form.save")}
          </button>
        </div>
      </form>
      {dialog === "currency" && <CurrencyDialog t={t} locale={locale} here={page} />}
      {dialog === "category" && !state.archived && <CategoryDialog t={t} ledger={state.id} here={page} />}
      {dialog === "hint" && isHint(hint) && <HintDialog t={t} close={closeHref(page, ["h"])} hint={hint} />}
    </Page>
  );
}

/** New category, from the entry form (the app's dialog): an emoji and a name, added right away. */
function CategoryDialog({ t, ledger, here }: { t: T; ledger: string; here: string }) {
  const close = closeHref(here);
  return (
    <Dialog t={t} close={close} icon={icons.category} title={t("form.category.new")} class="category-dialog">
      <form method="post" action={`/l/${ledger}/categories`} id="dialog-form" class="category-fields">
        <input type="hidden" name="back" value={close} />
        <label class="field round emoji-field">
          <span>{t("form.category.emoji")}</span>
          <input name="emoji" maxlength={16} placeholder="🏷️" autocomplete="off" />
        </label>
        <label class="field round">
          <span>{t("form.category.name")}</span>
          <input name="name" maxlength={40} required autocomplete="off" />
        </label>
      </form>
      <DialogActions t={t} close={close} confirm={t("add")} form="dialog-form" />
    </Dialog>
  );
}

/** Reads the entry form into an Entry; throws with a readable message. */
function parseEntryForm(f: FormData, state: LedgerState, t: T) {
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const kind = s("kind") as Entry["kind"];
  if (!["expense", "income", "transfer", "payment"].includes(kind)) throw new Error(t("form.kind"));
  const currency = s("currency") || state.currency;
  if (!isCurrency(currency)) throw new Error(t("new.currency.invalid"));
  const amount = parseAmount(s("amount"), currency);
  if (!amount || amount <= 0) throw new Error(t("form.err.amount"));
  let rate: string | null = null;
  if (currency !== state.currency) {
    const r = s("rate").replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(r) || Number(r) <= 0) throw new Error(t("form.err.rate"));
    rate = r;
  }
  const date = s("date");
  if (!isDate(date)) throw new Error(t("form.err.date"));
  const members = state.members.map((m) => m.id);
  let payers: Entry["payers"];
  let split: Entry["split"];
  if (kind === "transfer" || kind === "payment") {
    const from = s("from");
    const to = s("to");
    if (!members.includes(from) || !members.includes(to)) throw new Error(t("form.err.fromto"));
    if (from === to) throw new Error(t("form.err.samefromto"));
    payers = [{ member: from, amount }];
    split = { mode: "exact", parts: [{ member: to, value: amount }] };
  } else {
    // One payer pays it all; with two or more (or the old "several people paid" switch) each says how much.
    const chosen = f.getAll("payer").map(String).filter((p) => members.includes(p));
    if (f.get("multi") || chosen.length > 1) {
      payers = [];
      for (const m of members) {
        const v = s(`pay_${m}`);
        if (!v) continue;
        const a = parseAmount(v, currency);
        if (a === null) throw new Error(t("form.err.payers"));
        if (a > 0) payers.push({ member: m, amount: a });
      }
      if (payers.reduce((x, p) => x + p.amount, 0) !== amount) throw new Error(t("form.err.payers"));
    } else {
      const p = chosen[0];
      if (!p) throw new Error(t("form.err.payer"));
      payers = [{ member: p, amount }];
    }
    const mode = (["equal", "shares", "exact"].includes(s("split_mode")) ? s("split_mode") : "equal") as Entry["split"]["mode"];
    const parts: Entry["split"]["parts"] = [];
    for (const m of members) {
      if (!f.get(`in_${m}`)) continue;
      if (mode === "equal") parts.push({ member: m, value: 1 });
      else if (mode === "shares") {
        const n = Number(s(`share_${m}`) || "1");
        if (!Number.isInteger(n) || n < 0) throw new Error(t("form.err.shares"));
        if (n > 0) parts.push({ member: m, value: n });
      } else {
        const a = s(`exact_${m}`) ? parseAmount(s(`exact_${m}`), currency) : 0;
        if (a === null) throw new Error(t("form.err.exact"));
        parts.push({ member: m, value: a });
      }
    }
    if (!parts.length) throw new Error(t("form.err.nobody"));
    if (mode === "exact" && parts.reduce((x, p) => x + p.value, 0) !== amount) throw new Error(t("form.err.exact"));
    split = { mode, parts };
  }
  let category: string | null = s("category") || null;
  if (kind === "transfer" || kind === "payment") category = null;
  const entry: Entry = {
    kind,
    title: kind === "transfer" || kind === "payment" ? s("title") : s("title") || "",
    date,
    currency,
    amount,
    rate,
    payers,
    split,
    category,
    note: s("note") || null,
    photo: s("photo") || null,
    rule: null,
    occurrence: null,
  };
  if ((kind === "expense" || kind === "income") && !entry.title) throw new Error(t("form.err.title"));
  let repeat: { mode: "auto" | "confirm"; every: "week" | "month" | "year"; interval: number; end: string | null } | null = null;
  const every = s("repeat");
  if (every === "week" || every === "month" || every === "year") {
    const interval = Math.max(1, Math.min(120, Number(s("repeat_interval") || "1") || 1));
    const end = isDate(s("repeat_end")) ? s("repeat_end") : null;
    repeat = { mode: s("repeat_mode") === "confirm" ? "confirm" : "auto", every, interval, end };
  }
  return { entry, repeat };
}
