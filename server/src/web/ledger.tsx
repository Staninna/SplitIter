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
  settle,
} from "../domain";
import { isDate, today } from "../dates";
import type { Env } from "../http";
import { prettyIban } from "../http";
import type { Locale, T } from "../i18n";
import { digits, format, isCurrency, parseAmount, plain } from "../money";
import {
  categoryLabel,
  categoryList,
  describe,
  dueList,
  entryTitle,
  ledgerName,
  memberName,
  sortedEntries,
  stats,
} from "../present";
import { rateFor } from "../rates";
import { newId } from "../store";
import { Avatar, dateLabel, Empty, Icon, icons, Money, Notice, Page, relTime } from "./layout";
import { back, base, CURRENCIES, errMsg, Flash, NobodyToPick, qrSvg, tr, type WebCtx } from "./routes";
import { BarList, MonthChart } from "./stats";

const TABS = ["entries", "balances", "activity", "stats", "more"] as const;
type Tab = (typeof TABS)[number];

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
    return back(c, to, { err: errMsg(e) });
  }
  return back(c, to, ok ? { ok } : undefined);
}

/** EPC QR ("SEPA credit transfer") payload, understood by European banking apps. */
function epc(name: string, iban: string, amountCents: number, text: string): string {
  return ["BCD", "002", "1", "SCT", "", name.slice(0, 70), iban, `EUR${(amountCents / 100).toFixed(2)}`, "", "", text.slice(0, 140)].join("\n");
}

function Tabs({ id, tab, t }: { id: string; tab: Tab; t: T }) {
  return (
    <nav class="tabs" aria-label="Ledger">
      {TABS.map((x) => (
        <a href={`/l/${id}?tab=${x}`} class={x === tab ? "tab active" : "tab"} aria-current={x === tab ? "page" : undefined}>
          <span class="tab-label">{t("tab." + x)}</span>
        </a>
      ))}
    </nav>
  );
}

/** The leading badge of an entry: its category's emoji, or an icon for the kind. */
function EntryBadge({ state, entry, locale, large }: { state: LedgerState; entry: Entry; locale: Locale; large?: boolean }) {
  const cat = entry.kind === "expense" || entry.kind === "income" ? categoryLabel(state, entry.category, locale) : null;
  const cls = (tone: string) => `badge ${tone}${large ? " large" : ""}`;
  if (cat)
    return (
      <span class={cls("emoji")} aria-hidden="true">
        {cat.emoji}
      </span>
    );
  const icon =
    entry.kind === "payment" ? icons.paid : entry.kind === "transfer" ? icons.swap : entry.kind === "income" ? icons.income : icons.shapes;
  const tone = entry.kind === "payment" ? "paid" : entry.kind === "transfer" ? "swap" : entry.kind === "income" ? "income" : "plain";
  return (
    <span class={cls(tone)} aria-hidden="true">
      <Icon d={icon} size={large ? 32 : 22} />
    </span>
  );
}

/** An entry's title for the signed-in user: payments and transfers say "you" instead of their name. */
function webEntryTitle(c: WebCtx, state: LedgerState, e: EntryState): string {
  const v = current(e);
  const store = c.get("store");
  const locale = c.get("locale");
  if (v.title || (v.kind !== "payment" && v.kind !== "transfer")) return entryTitle(store, state, e, locale);
  const me = memberOfUser(state, c.get("user").id)?.id;
  const from = v.payers[0]?.member;
  const to = v.split.parts[0]?.member;
  const t = tr(c);
  if (from === me) return t(`${v.kind}.title.youfrom`, { to: memberName(store, state, to) });
  if (to === me) return t(`${v.kind}.title.youto`, { from: memberName(store, state, from) });
  return entryTitle(store, state, e, locale);
}

/** "Anna, Bram and Cleo" in the page's language. */
function listNames(names: string[], locale: Locale): string {
  return new Intl.ListFormat(locale === "nl" ? "nl-NL" : "en-GB", { type: "conjunction" }).format(names);
}

export function ledgerRoutes() {
  const app = new Hono<Env>();

  // ---- the ledger page ----------------------------------------------------------------------------
  app.get("/:id", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const t = tr(c);
    const locale = c.get("locale");
    const store = c.get("store");
    const u = c.get("user");
    const me = memberOfUser(state, u.id)!;
    const bal = balances(state);
    const tab = (TABS as readonly string[]).includes(c.req.query("tab") ?? "") ? (c.req.query("tab") as Tab) : "entries";
    const name = ledgerName(store, state, u.id);
    const ro = state.archived;
    const who = (mid: string) => (mid === me.id ? t("you.cap") : memberName(store, state, mid));
    let body: any;

    if (tab === "entries") {
      const due = dueList(state);
      const entries = sortedEntries(state);
      const days: { date: string; items: EntryState[] }[] = [];
      for (const e of entries) {
        const d = current(e).date;
        if (days.at(-1)?.date !== d) days.push({ date: d, items: [] });
        days.at(-1)!.items.push(e);
      }
      body = (
        <>
          {due.length > 0 && !ro && (
            <section class="card due stack">
              <h2 class="card-title">
                <Icon d={icons.repeat} size={20} /> {t("due.title")}
              </h2>
              {due.map((d) => (
                <div class="due-row">
                  <span class="due-text">{t("due.text", { title: d.title, date: dateLabel(d.occurrence, locale), amount: format(d.amount, d.currency, locale) })}</span>
                  <div class="due-actions">
                    <form method="post" action={`/l/${state.id}/due/skip`}>
                      <input type="hidden" name="rule" value={d.rule} />
                      <input type="hidden" name="occurrence" value={d.occurrence} />
                      <button class="btn text small" type="submit">
                        {t("skip")}
                      </button>
                    </form>
                    <a class="btn filled small" href={`/l/${state.id}/add?rule=${d.rule}&occurrence=${d.occurrence}`}>
                      {t("confirm")}
                    </a>
                  </div>
                </div>
              ))}
            </section>
          )}
          {entries.length === 0 && <Empty icon={icons.receipt} title={t("entries.empty.title")} text={t("entries.empty")} />}
          {days.map((day) => (
            <section class="day">
              <h3 class="date-head">{dateLabel(day.date, locale)}</h3>
              <div class="list">
                {day.items.map((e) => {
                  const v = current(e);
                  const mine = e.voided ? 0 : (eff(state, e).get(me.id) ?? 0);
                  const shared = v.kind === "expense" || v.kind === "income";
                  const payer = v.payers.length > 1 ? null : v.payers[0].member;
                  const sub = e.voided
                    ? t("entry.deleted")
                    : !shared
                      ? t("kind." + v.kind)
                      : payer === null
                        ? t("entry.paidby.many", { n: v.payers.length })
                        : v.kind === "income"
                          ? payer === me.id
                            ? t("entry.youreceived")
                            : t("entry.received", { name: memberName(store, state, payer) })
                          : payer === me.id
                            ? t("entry.youpaid")
                            : t("entry.paidby", { name: memberName(store, state, payer) });
                  return (
                    <a class={e.voided ? "list-item entry voided" : "list-item entry"} href={`/l/${state.id}/e/${e.id}`}>
                      <EntryBadge state={state} entry={v} locale={locale} />
                      <span class="li-main">
                        <span class="li-title">{webEntryTitle(c, state, e)}</span>
                        <span class="li-sub">
                          {sub}
                          {v.rule && <Icon d={icons.repeat} size={14} />}
                          {v.photo && <Icon d={icons.photo} size={14} />}
                        </span>
                      </span>
                      <span class="li-end">
                        <Money amount={v.amount} currency={v.currency} locale={locale} />
                        {!e.voided && (
                          <span class={mine > 0 ? "li-meta pos" : mine < 0 ? "li-meta neg" : "li-meta"}>
                            {mine === 0 ? t("entry.notinvolved") : (mine > 0 ? "+" : "") + format(mine, state.currency, locale)}
                          </span>
                        )}
                      </span>
                    </a>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      );
    } else if (tab === "balances") {
      const tr2 = settle(state);
      const ibanOf = (mid: string) => {
        const m = state.members.find((x) => x.id === mid)!;
        return m.user ? (store.user(m.user)?.iban ?? null) : null;
      };
      const qrs = await Promise.all(
        tr2.map(async (x) => {
          const iban = ibanOf(x.to);
          if (!iban || state.currency !== "EUR") return { iban, qr: null };
          return { iban, qr: await qrSvg(epc(memberName(store, state, x.to), iban, x.amount, `SplitIter ${name}`)) };
        }),
      );
      // Said once below the cards: who can't get a QR code. Guests have no profile, so they don't count.
      const noIban = [...new Set(tr2.map((x) => x.to))].filter((mid) => {
        const m = state.members.find((x) => x.id === mid)!;
        return m.user && !ibanOf(mid);
      });
      const othersNoIban = noIban.filter((mid) => mid !== me.id).map((mid) => memberName(store, state, mid));
      body = (
        <>
          <div class="list">
            {state.members
              .filter((m) => !m.left || (bal.get(m.id) ?? 0) !== 0)
              .map((m) => {
                const b = bal.get(m.id) ?? 0;
                return (
                  <div class="list-item">
                    <Avatar name={memberName(store, state, m.id)} />
                    <span class="li-main">
                      <span class="li-title">
                        {memberName(store, state, m.id)}
                        {m.id === me.id && <span class="chip small">{t("you")}</span>}
                        {!m.user && <span class="chip small plain">{t("guest")}</span>}
                      </span>
                    </span>
                    <Money amount={b} currency={state.currency} locale={locale} signed />
                  </div>
                );
              })}
          </div>
          <section class="group">
            <h2 class="section">{t("settle.title")}</h2>
            {tr2.length === 0 ? (
              <Empty icon={icons.paid} text={t("settle.none")} />
            ) : (
              <>
                <p class="quiet">{t("settle.help")}</p>
                {tr2.map((x, i) => {
                  const text =
                    x.from === me.id
                      ? t("settle.youpay", { to: memberName(store, state, x.to) })
                      : x.to === me.id
                        ? t("settle.paysyou", { from: memberName(store, state, x.from) })
                        : t("settle.pays", { from: memberName(store, state, x.from), to: memberName(store, state, x.to) });
                  const tone = x.from === me.id ? "settle mine" : x.to === me.id ? "settle tome" : "settle";
                  return (
                    <div class={`card ${tone}`}>
                      <div class="settle-head">
                        <span class="pair" aria-hidden="true">
                          <Avatar name={memberName(store, state, x.from)} />
                          <Avatar name={memberName(store, state, x.to)} />
                        </span>
                        <span class="settle-line">{text}</span>
                        <span class="settle-amount amount">{format(x.amount, state.currency, locale)}</span>
                      </div>
                      {qrs[i].iban && (
                        <details class="pay">
                          <summary>
                            {t("settle.paywith")}
                            <Icon d={icons.chevron} size={20} />
                          </summary>
                          <div class="stack">
                            <div class="row">
                              <input class="grow mono" value={prettyIban(qrs[i].iban!)} readonly aria-label="IBAN" />
                              <button class="btn tonal" type="button" data-copy={qrs[i].iban!} data-copied={t("copied")}>
                                <Icon d={icons.copy} size={18} /> {t("copy")}
                              </button>
                            </div>
                            {qrs[i].qr && (
                              <figure class="qr-fig">
                                <div class="qr" dangerouslySetInnerHTML={{ __html: qrs[i].qr! }} />
                                <figcaption class="help">{t("settle.qr")}</figcaption>
                              </figure>
                            )}
                          </div>
                        </details>
                      )}
                      {!ro && (
                        <form method="post" action={`/l/${state.id}/settle`} class="actions-end">
                          <input type="hidden" name="from" value={x.from} />
                          <input type="hidden" name="to" value={x.to} />
                          <input type="hidden" name="amount" value={String(x.amount)} />
                          <button class={x.from === me.id ? "btn filled" : x.to === me.id ? "btn tonal" : "btn outlined"} type="submit">
                            <Icon d={icons.check} size={18} /> {t("settle.mark")}
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })}
                {noIban.includes(me.id) && (
                  <p class="info-line">
                    <Icon d={icons.info} size={18} />
                    <span>
                      {t("settle.noiban.me")} <a href="/me">{t("settle.noiban.me.go")}</a>
                    </span>
                  </p>
                )}
                {othersNoIban.length > 0 && (
                  <p class="info-line">
                    <Icon d={icons.info} size={18} />
                    <span>{t("settle.noiban.others", { names: listNames(othersNoIban, locale) })}</span>
                  </p>
                )}
              </>
            )}
          </section>
        </>
      );
    } else if (tab === "activity") {
      const evs = store.recentEvents(state.id, 200);
      body = (
        <ol class="list activity">
          {evs.map((ev) => {
            const author = ev.user === "system" ? "SplitIter" : (store.user(ev.user)?.name ?? "?");
            return (
              <li class="list-item">
                <Avatar name={author} />
                <span class="li-main">
                  <span class="li-title wrap">{describe(store, state, ev, locale)}</span>
                  <span class="li-sub">{relTime(ev.at, locale)}</span>
                </span>
              </li>
            );
          })}
        </ol>
      );
    } else if (tab === "stats") {
      const from = c.req.query("from");
      const to = c.req.query("to");
      const s = stats(store, state, locale, isDate(from) ? from : undefined, isDate(to) ? to : undefined);
      // The app's quick ranges; the date fields below stay for any other range.
      const day = today();
      const ranges = [
        { label: "stats.range.all", from: "" },
        { label: "stats.range.month", from: day.slice(0, 8) + "01" },
        { label: "stats.range.year", from: day.slice(0, 5) + "01-01" },
      ];
      const fromNow = isDate(from) ? from : "";
      const toNow = isDate(to) ? to : "";
      body = (
        <>
          <nav class="range-chips" aria-label={t("tab.stats")}>
            {ranges.map((r) => {
              const active = !toNow && fromNow === r.from;
              return (
                <a
                  class={active ? "chip active" : "chip"}
                  href={`/l/${state.id}?tab=stats${r.from ? `&from=${r.from}` : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  {t(r.label)}
                </a>
              );
            })}
          </nav>
          <form method="get" action={`/l/${state.id}`} class="filters">
            <input type="hidden" name="tab" value="stats" />
            <label class="field">
              <span>{t("stats.from")}</span>
              <input type="date" name="from" value={isDate(from) ? from : ""} />
            </label>
            <label class="field">
              <span>{t("stats.to")}</span>
              <input type="date" name="to" value={isDate(to) ? to : ""} />
            </label>
            <button class="btn tonal" type="submit">
              {t("stats.apply")}
            </button>
          </form>
          {s.total === 0 ? (
            <Empty icon={icons.shapes} text={t("stats.empty")} />
          ) : (
            <>
              <div class="card stat-total">
                <span class="hero-label">{t("stats.total")}</span>
                <span class="amount hero-amount">{format(s.total, s.currency, locale)}</span>
              </div>
              <section class="group">
                <h2 class="section">{t("stats.bycategory")}</h2>
                <div class="card">
                  <BarList rows={s.by_category.map((x) => ({ label: `${x.emoji} ${x.name}`, value: x.amount }))} currency={s.currency} locale={locale} />
                </div>
              </section>
              <section class="group">
                <h2 class="section">{t("stats.bymember")}</h2>
                <div class="card">
                  <BarList
                    rows={s.by_member.map((x) => ({ label: who(x.member), value: x.share, extra: x.paid }))}
                    currency={s.currency}
                    locale={locale}
                    legend={[t("stats.share"), t("stats.paid")]}
                  />
                </div>
              </section>
              <section class="group">
                <h2 class="section">{t("stats.bymonth")}</h2>
                <div class="card">
                  <MonthChart rows={s.by_month} currency={s.currency} locale={locale} />
                </div>
              </section>
            </>
          )}
        </>
      );
    } else {
      body = <More c={c} state={state} t={t} locale={locale} />;
    }

    const myBal = bal.get(me.id) ?? 0;
    const tone = myBal > 0 ? "pos" : myBal < 0 ? "neg" : "zero";
    const count = state.members.filter((m) => !m.left).length;
    return c.html(
      <Page
        {...base(c)}
        title={name}
        nav="home"
        back="/"
        ledger={state.id}
        fab={ro || tab === "more" ? null : { href: `/l/${state.id}/add`, label: t("entry.add") }}
      >
        <Flash c={c} />
        {ro && (
          <Notice kind="info">
            <span class="grow">{t("archived")}</span>
            <form method="post" action={`/l/${state.id}/unarchive`}>
              <button class="btn text small" type="submit">
                {t("more.unarchive")}
              </button>
            </form>
          </Notice>
        )}
        <section class={`ledger-hero ${tone}`}>
          <div class="hero-top">
            <span class="hero-label">{t(myBal > 0 ? "hero.get" : myBal < 0 ? "hero.owe" : "hero.zero")}</span>
            <span class="hero-chips">
              <span class="hero-chip">
                <Icon d={icons.people} size={16} />
                {state.kind === "group" ? count : t("home.direct")}
              </span>
              <span class="hero-chip">{state.currency}</span>
            </span>
          </div>
          <span class="amount hero-amount">{format(Math.abs(myBal), state.currency, locale)}</span>
          {myBal !== 0 && tab !== "balances" && (
            <a class="btn hero-btn small" href={`/l/${state.id}?tab=balances`}>
              {t("settle.title")}
              <Icon d={icons.arrow} size={18} />
            </a>
          )}
        </section>
        <Tabs id={state.id} tab={tab} t={t} />
        <div id="tab-body">{body}</div>
      </Page>,
    );
  });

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
    const formUrl = entryId ? `/l/${state.id}/e/${entryId}/edit` : `/l/${state.id}/add`;
    let parsed: ReturnType<typeof parseEntryForm>;
    try {
      parsed = parseEntryForm(f, state, t);
    } catch (e) {
      return back(c, formUrl, { err: (e as Error).message });
    }
    try {
      // A new category typed into the form comes first.
      if (parsed.newCategory) {
        const cid = newId();
        store.append(state.id, { id: newId(), type: "category.added", data: { id: cid, ...parsed.newCategory } }, u.id);
        parsed.entry.category = cid;
      }
      if (entryId) {
        store.append(state.id, { id: String(f.get("event_id") || newId()), type: "entry.revised", data: { id: entryId, ...parsed.entry } }, u.id);
        return c.redirect(`/l/${state.id}/e/${entryId}`, 303);
      }
      let ruleId = String(f.get("rule") ?? "");
      let occ = String(f.get("occurrence") ?? "");
      if (parsed.repeat) {
        // The rule comes first, and this entry is its first occurrence, so it is never added twice.
        const { date: _d, rule: _r, occurrence: _o, ...template } = parsed.entry;
        ruleId = newId();
        occ = parsed.entry.date;
        store.append(state.id, { id: newId(), type: "rule.created", data: { id: ruleId, ...parsed.repeat, start: occ, template } }, u.id);
      }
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
      return back(c, formUrl, { err: errMsg(e) });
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
    return c.html(
      <Page
        {...base(c)}
        title={t("kind." + v.kind)}
        nav="home"
        back={`/l/${state.id}`}
        ledger={state.id}
        actions={
          !ro && !e.voided ? (
            <a class="icon-btn" href={`/l/${state.id}/e/${e.id}/edit`} aria-label={t("edit")} title={t("edit")}>
              <Icon d={icons.edit} />
            </a>
          ) : null
        }
      >
        <Flash c={c} />
        {e.voided && <Notice kind="info">{t("entry.deleted")}</Notice>}
        <section class="entry-hero">
          <EntryBadge state={state} entry={v} locale={locale} large />
          <h2 class="entry-title">{webEntryTitle(c, state, e)}</h2>
          <span class={e.voided ? "amount hero-amount voided" : "amount hero-amount"}>{format(v.amount, v.currency, locale)}</span>
          {v.currency !== state.currency && (
            <span class="help">
              {t("form.converted", { currency: state.currency, amount: format(eff2total(state, e), state.currency, locale) })}, {t("form.rate")} {v.rate}
            </span>
          )}
          <span class="chips center">
            <span class="chip">{dateLabel(v.date, locale)}</span>
            {cat && (
              <span class="chip">
                {cat.emoji} {cat.name}
              </span>
            )}
            {v.rule && (
              <span class="chip">
                <Icon d={icons.repeat} size={16} /> {t("entry.auto")}
              </span>
            )}
          </span>
        </section>
        {(v.note || v.photo) && (
          <div class="card stack">
            {v.note && <p class="note">{v.note}</p>}
            {v.photo && (
              <a href={`/api/photos/${v.photo}`} target="_blank" rel="noopener" class="photo" hx-boost="false">
                <img src={`/api/photos/${v.photo}`} alt={t("entry.photo")} loading="lazy" />
              </a>
            )}
          </div>
        )}
        <div class="list">
          {state.members
            .filter((m) => effects.has(m.id))
            .map((m) => {
              const paid = v.payers.find((p) => p.member === m.id);
              return (
                <div class="list-item">
                  <Avatar name={memberName(store, state, m.id)} />
                  <span class="li-main">
                    <span class="li-title">
                      {memberName(store, state, m.id)}
                      {m.id === me.id && <span class="chip small">{t("you")}</span>}
                    </span>
                    {paid && (
                      <span class="li-sub">
                        {t(v.kind === "income" ? "form.receivedby" : "form.paidby")}
                        {v.payers.length > 1 ? `, ${format(paid.amount, v.currency, locale)}` : ""}
                      </span>
                    )}
                  </span>
                  <Money amount={e.voided ? 0 : effects.get(m.id)!} currency={state.currency} locale={locale} signed />
                </div>
              );
            })}
        </div>
        <section class="group">
          <h2 class="section">{t("entry.history")}</h2>
          <ol class="list">
            {[...e.versions].reverse().map((ver) => (
              <li class="list-item">
                <span class="lead-icon small">
                  <Icon d={ver.version === 1 ? icons.add : icons.edit} size={18} />
                </span>
                <span class="li-main">
                  <span class="li-title">
                    {t("entry.version", { n: ver.version })}: {ver.title && ver.title !== v.title ? `${ver.title}, ` : ""}{format(ver.amount, ver.currency, locale)}, {dateLabel(ver.date, locale)}
                  </span>
                  <span class="li-sub">{t("entry.versionby", { name: ver.by === "system" ? "SplitIter" : (store.user(ver.by)?.name ?? "?"), time: relTime(ver.at, locale) })}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
        {!ro && (
          <form method="post" action={`/l/${state.id}/e/${e.id}/${e.voided ? "restore" : "void"}`} class="actions-end">
            <button class={e.voided ? "btn tonal" : "btn outlined danger"} type="submit">
              <Icon d={e.voided ? icons.history : icons.delete} size={18} />
              {e.voided ? t("restore") : t("delete")}
            </button>
          </form>
        )}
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
      `/l/${state.id}?tab=balances`,
    );
  });

  app.post("/:id/due/skip", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return act(c, state, "rule.skipped", { id: String(f.get("rule")), occurrence: String(f.get("occurrence")) }, `/l/${state.id}`);
  });

  app.post("/:id/rules/:rid/stop", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return act(c, state, "rule.stopped", { id: c.req.param("rid") }, `/l/${state.id}?tab=more`);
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
    return c.html(<EntryForm c={c} state={state} entry={prefill} schedule={{ id: null, mode: "auto", every: "month", interval: 1, end: null }} />);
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
    const formUrl = ruleId ? `/l/${state.id}/rules/${ruleId}/edit` : `/l/${state.id}/rules/new`;
    let parsed: ReturnType<typeof parseEntryForm>;
    try {
      parsed = parseEntryForm(f, state, t);
      if (!parsed.repeat) throw new Error(t("rule.every.need"));
    } catch (e) {
      return back(c, formUrl, { err: (e as Error).message });
    }
    try {
      if (parsed.newCategory) {
        const cid = newId();
        store.append(state.id, { id: newId(), type: "category.added", data: { id: cid, ...parsed.newCategory } }, u.id);
        parsed.entry.category = cid;
      }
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
      return back(c, formUrl, { err: errMsg(e) });
    }
    return c.redirect(`/l/${state.id}?tab=more`, 303);
  });

  // ---- members, categories, settings ------------------------------------------------------------------
  app.post("/:id/members", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const store = c.get("store");
    const userId = String(f.get("user") ?? "");
    const guest = String(f.get("guest") ?? "").trim();
    const to = `/l/${state.id}?tab=more`;
    if (userId) {
      const o = store.user(userId);
      if (!o) return back(c, to);
      const existing = memberOfUser(state, o.id);
      if (existing?.left) return act(c, state, "member.rejoined", { id: existing.id }, to);
      return act(c, state, "member.added", { id: newId(), name: o.name, user: o.id }, to);
    }
    if (guest) return act(c, state, "member.added", { id: newId(), name: guest.slice(0, 60), user: null }, to);
    return back(c, to);
  });

  app.post("/:id/members/:mid", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const mid = c.req.param("mid");
    const to = `/l/${state.id}?tab=more`;
    switch (String(f.get("action"))) {
      case "rename":
        return act(c, state, "member.renamed", { id: mid, name: String(f.get("name") ?? "") }, to);
      case "link":
        return act(c, state, "member.linked", { id: mid, user: String(f.get("user") ?? "") }, to);
      case "leave":
        return act(c, state, "member.left", { id: mid }, to);
      case "rejoin":
        return act(c, state, "member.rejoined", { id: mid }, to);
    }
    return back(c, to);
  });

  app.post("/:id/categories", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return act(c, state, "category.added", { id: newId(), name: String(f.get("name") ?? ""), emoji: String(f.get("emoji") || "🏷️") }, `/l/${state.id}?tab=more`);
  });

  app.post("/:id/rename", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    return act(c, state, "ledger.updated", { name: String(f.get("name") ?? "") }, `/l/${state.id}?tab=more`);
  });

  app.post("/:id/archive", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return act(c, state, "ledger.archived", {}, `/l/${state.id}`);
  });

  app.post("/:id/unarchive", (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    return act(c, state, "ledger.unarchived", {}, `/l/${state.id}`);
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

function eff(state: LedgerState, e: EntryState) {
  return entryEffects(state, current(e));
}
function eff2total(state: LedgerState, e: EntryState) {
  return converted(state, current(e));
}

function More({ c, state, t, locale }: { c: WebCtx; state: LedgerState; t: T; locale: Locale }) {
  const store = c.get("store");
  const u = c.get("user");
  const bal = balances(state);
  const ro = state.archived;
  // New people come from those you share a group with; members already here stay either way.
  const users = store.pickable(u.id);
  const memberUsers = new Set(state.members.filter((m) => m.user && !m.left).map((m) => m.user));
  const addable = users.filter((x) => !memberUsers.has(x.id));
  const linkable = users.filter((x) => !state.members.some((m) => m.user === x.id));
  return (
    <>
      <section class="group">
        <h2 class="section">{t("more.members")}</h2>
        <div class="list">
          {state.members.map((m) => {
            const canEdit = !ro && (!m.user || state.kind === "group");
            const Head = () => (
              <>
                <Avatar name={memberName(store, state, m.id)} />
                <span class="li-main">
                  <span class="li-title">
                    {memberName(store, state, m.id)}
                    {m.user === u.id && <span class="chip small">{t("you")}</span>}
                    {!m.user && <span class="chip small plain">{t("guest")}</span>}
                    {m.left && <span class="chip small warn">{t("left")}</span>}
                  </span>
                </span>
                <Money amount={bal.get(m.id) ?? 0} currency={state.currency} locale={locale} signed />
              </>
            );
            if (!canEdit)
              return (
                <div class="list-item">
                  <Head />
                </div>
              );
            return (
              <details class="list-item expand">
                <summary>
                  <Head />
                  <span class="expand-icon">
                    <Icon d={icons.chevron} size={20} />
                  </span>
                </summary>
                <div class="expand-body stack">
                  {!m.user && (
                    <>
                      <form method="post" action={`/l/${state.id}/members/${m.id}`} class="row">
                        <input type="hidden" name="action" value="rename" />
                        <input name="name" value={m.name} class="grow" maxlength={60} aria-label={t("more.rename")} />
                        <button class="btn tonal" type="submit">
                          {t("more.rename")}
                        </button>
                      </form>
                      {linkable.length === 0 && users.length === 0 && <NobodyToPick t={t} />}
                      {linkable.length > 0 && (
                        <form method="post" action={`/l/${state.id}/members/${m.id}`} class="row">
                          <input type="hidden" name="action" value="link" />
                          <select name="user" class="grow" aria-label={t("more.link")}>
                            {linkable.map((x) => (
                              <option value={x.id}>{x.name}</option>
                            ))}
                          </select>
                          <button class="btn tonal" type="submit">
                            <Icon d={icons.link} size={18} />
                            {t("more.link")}
                          </button>
                        </form>
                      )}
                    </>
                  )}
                  {state.kind === "group" && (
                    <form method="post" action={`/l/${state.id}/members/${m.id}`} class="row wrap">
                      <input type="hidden" name="action" value={m.left ? "rejoin" : "leave"} />
                      <button class="btn outlined small" type="submit" disabled={!m.left && (bal.get(m.id) ?? 0) !== 0}>
                        {m.left ? t("more.rejoin") : t("more.leave")}
                      </button>
                      {!m.left && <small class="help grow">{t("more.leave.help")}</small>}
                    </form>
                  )}
                </div>
              </details>
            );
          })}
        </div>
        {!ro && state.kind === "group" && (
          <form method="post" action={`/l/${state.id}/members`} class="card stack">
            {users.length === 0 && <NobodyToPick t={t} />}
            {addable.length > 0 && (
              <label class="field">
                <span>{t("more.addmember")}</span>
                <select name="user">
                  <option value=""></option>
                  {addable.map((x) => (
                    <option value={x.id}>{x.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label class="field">
              <span>{t("more.addguest")}</span>
              <input name="guest" maxlength={60} />
            </label>
            <div class="actions-end">
              <button class="btn tonal" type="submit">
                <Icon d={icons.personAdd} size={18} />
                {t("add")}
              </button>
            </div>
          </form>
        )}
      </section>

      <section class="group">
        <h2 class="section">{t("more.rules")}</h2>
        {state.rules.size === 0 ? (
          <p class="quiet">{t("more.rules.empty")}</p>
        ) : (
          <div class="list">
            {[...state.rules.values()].map((r) => (
              <div class="list-item">
                <span class="lead-icon">
                  <Icon d={icons.repeat} />
                </span>
                <span class="li-main">
                  <span class="li-title">
                    {r.template.title}, {format(r.template.amount, r.template.currency, locale)}
                  </span>
                  <span class="li-sub">
                    {t("form.repeat." + r.every)}
                    {r.interval > 1 ? ` (${r.interval}x)` : ""}, {r.mode === "auto" ? t("more.rule.auto") : t("more.rule.confirm")}
                    {r.stopped ? `, ${t("more.rule.stopped")}` : ""}
                  </span>
                </span>
                {!r.stopped && !ro && (
                  <>
                    <a class="icon-btn" href={`/l/${state.id}/rules/${r.id}/edit`} aria-label={t("rule.edit")} title={t("rule.edit")}>
                      <Icon d={icons.edit} size={20} />
                    </a>
                    <form method="post" action={`/l/${state.id}/rules/${r.id}/stop`}>
                      <button class="btn text small" type="submit">
                        {t("stop")}
                      </button>
                    </form>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        {!ro && (
          <div class="actions-end">
            <a class="btn tonal" href={`/l/${state.id}/rules/new`}>
              <Icon d={icons.repeat} size={18} />
              {t("rule.new")}
            </a>
          </div>
        )}
      </section>

      <section class="group">
        <h2 class="section">{t("more.categories")}</h2>
        <div class="card stack">
          <div class="chips">
            {categoryList(state, locale).map((x) => (
              <span class="chip">
                {x.emoji} {x.name}
              </span>
            ))}
          </div>
          {!ro && (
            <form method="post" action={`/l/${state.id}/categories`} class="row">
              <input name="emoji" class="emoji-input" maxlength={8} placeholder="🏷️" aria-label="emoji" />
              <input name="name" class="grow" required maxlength={40} placeholder={t("form.category.new")} aria-label={t("form.category.new")} />
              <button class="btn tonal" type="submit">
                {t("add")}
              </button>
            </form>
          )}
        </div>
      </section>

      <section class="group">
        <h2 class="section">{t("more.export")}</h2>
        <div class="list">
          <a class="list-item" href={`/api/ledgers/${state.id}/export.csv`} hx-boost="false" download>
            <span class="lead-icon">
              <Icon d={icons.download} />
            </span>
            <span class="li-main">
              <span class="li-title">{t("more.export.csv")}</span>
            </span>
          </a>
          <a class="list-item" href={`/api/ledgers/${state.id}/export.json`} hx-boost="false" download>
            <span class="lead-icon">
              <Icon d={icons.download} />
            </span>
            <span class="li-main">
              <span class="li-title">{t("more.export.json")}</span>
            </span>
          </a>
        </div>
      </section>

      <section class="group">
        <h2 class="section">{t("more.settings")}</h2>
        <div class="card stack">
          {state.kind === "group" && !ro && (
            <form method="post" action={`/l/${state.id}/rename`} class="row">
              <label class="field grow">
                <span>{t("new.name")}</span>
                <input name="name" value={state.name} required maxlength={100} />
              </label>
              <button class="btn tonal" type="submit">
                {t("more.rename")}
              </button>
            </form>
          )}
          <form method="post" action={`/l/${state.id}/${ro ? "unarchive" : "archive"}`} class="stack-tight">
            {!ro && <p class="help">{t("more.archive.help")}</p>}
            <div class="actions-end">
              <button class="btn outlined" type="submit">
                <Icon d={icons.archive} size={18} />
                {ro ? t("more.unarchive") : t("more.archive")}
              </button>
            </div>
          </form>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// The entry form

function EntryForm({
  c,
  state,
  entry,
  entryId,
  rule,
  schedule,
}: {
  c: WebCtx;
  state: LedgerState;
  entry: Partial<Entry>;
  entryId?: string;
  rule?: { id: string; occurrence: string };
  /** Edits a repeating entry instead: its schedule, and `id` null for a new one. */
  schedule?: { id: string | null; mode: "auto" | "confirm"; every: "week" | "month" | "year"; interval: number; end: string | null };
}) {
  const t = tr(c);
  const locale = c.get("locale");
  const store = c.get("store");
  const me = memberOfUser(state, c.get("user").id)!;
  const kind = entry.kind ?? "expense";
  const currency = entry.currency ?? state.currency;
  const named = new Set([...(entry.payers ?? []).map((p) => p.member), ...(entry.split?.parts ?? []).map((p) => p.member)]);
  const members = state.members.filter((m) => !m.left || named.has(m.id));
  const parts = new Map((entry.split?.parts ?? []).map((p) => [p.member, p.value]));
  const mode = entry.split?.mode ?? "equal";
  const payers = entry.payers ?? [{ member: me.id, amount: 0 }];
  const multi = payers.length > 1;
  const isTransfer = kind === "transfer" || kind === "payment";
  const amountText = entry.amount ? plain(entry.amount, currency) : "";
  const cats = categoryList(state, locale);
  const title = schedule ? t(schedule.id ? "rule.edit" : "rule.new") : entryId ? t("form.edit") : t("form.new");
  const closeTo = schedule ? `/l/${state.id}?tab=more` : entryId ? `/l/${state.id}/e/${entryId}` : `/l/${state.id}`;
  const fromM = isTransfer ? payers[0]?.member : me.id;
  // A new transfer starts from the equal split prefill, so only an exact split names the receiver.
  const toM = (isTransfer && entry.split?.mode === "exact" ? entry.split.parts[0]?.member : undefined) ?? members.find((m) => m.id !== me.id)?.id;
  const currencies = CURRENCIES.includes(state.currency) ? CURRENCIES : [state.currency, ...CURRENCIES];
  const nameOf = (mid: string) => (mid === me.id ? t("you.cap") : memberName(store, state, mid));
  const KINDS = ["expense", "income", "transfer", "payment"] as const;
  return (
    <Page {...base(c)} title={title} nav={null} close back={closeTo} ledger={state.id}>
      <Flash c={c} />
      <form
        method="post"
        action={schedule ? `/l/${state.id}/rules/save` : `/l/${state.id}/save`}
        class="entry-form stack"
        id="entry-form"
        data-ledger={state.id}
        data-ledger-currency={state.currency}
        data-digits={String(digits(currency))}
        data-left={t("form.split.left", { amount: "{amount}" })}
        data-rate-ecb={t("form.rate.ecb", { date: "{date}" })}
        data-rate-none={t("form.rate.none")}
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
        <fieldset class="kind-pick">
          <legend class="sr-only">{t("form.kind")}</legend>
          <div class="segmented kinds">
            {KINDS.map((k) => (
              <label class="seg">
                <input type="radio" name="kind" value={k} checked={k === kind} />
                <Icon d={icons.check} size={18} />
                <span>{t(k === "transfer" ? "kind.transfer.short" : "kind." + k)}</span>
              </label>
            ))}
          </div>
          {KINDS.map((k) => (
            <p class={`help kind-help help-${k}`}>{t(`kind.${k}.help`)}</p>
          ))}
        </fieldset>

        <div class="amount-hero">
          <label class="amount-field">
            <span class="sr-only">{t("form.amount")}</span>
            <input name="amount" value={amountText} inputmode="decimal" required autocomplete="off" placeholder={locale === "nl" ? "0,00" : "0.00"} autofocus={!entryId} />
          </label>
          <label class="currency-pick">
            <span class="sr-only">{t("form.currency")}</span>
            <select name="currency">
              {currencies.map((x) => (
                <option value={x} selected={x === currency}>
                  {x}
                </option>
              ))}
            </select>
          </label>
          <div class="rate-field stack-tight" hidden={currency === state.currency}>
            <label class="field">
              <span class="rate-label" data-template={t("form.rate") + ", " + t("form.rate.help", { from: "{from}", to: state.currency })}>
                {t("form.rate")}, {t("form.rate.help", { from: currency, to: state.currency })}
              </span>
              <input name="rate" value={entry.rate ?? ""} inputmode="decimal" autocomplete="off" />
            </label>
            <small class="help rate-note"></small>
          </div>
        </div>

        <div class="card stack">
          <label class="field only-shared">
            <span>{t("form.title")}</span>
            <input name="title" value={entry.title ?? ""} maxlength={200} placeholder={t("form.title.placeholder")} />
          </label>
          <label class="field">
            <span>{schedule ? t("rule.start") : t("form.date")}</span>
            <input type="date" name="date" value={entry.date ?? today()} required />
          </label>
        </div>

        <div class="card stack only-transfer">
          <div class="row">
            <label class="field grow">
              <span>{t("form.from")}</span>
              <select name="from">
                {members.map((m) => (
                  <option value={m.id} selected={m.id === fromM}>
                    {nameOf(m.id)}
                  </option>
                ))}
              </select>
            </label>
            <span class="from-to" aria-hidden="true">
              <Icon d={icons.arrow} size={20} />
            </span>
            <label class="field grow">
              <span>{t("form.to")}</span>
              <select name="to">
                {members.map((m) => (
                  <option value={m.id} selected={m.id === toM}>
                    {nameOf(m.id)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <fieldset class="card stack only-shared">
          <legend class="card-title">
            <span class="label-expense">{t("form.paidby")}</span>
            <span class="label-income">{t("form.receivedby")}</span>
          </legend>
          <div class="payer-single chips">
            {members.map((m) => (
              <label class="chip choice">
                <input type="radio" name="payer" value={m.id} checked={(payers[0]?.member ?? me.id) === m.id} />
                <Icon d={icons.check} size={18} />
                <span>{nameOf(m.id)}</span>
              </label>
            ))}
          </div>
          <div class="payer-multi stack-tight">
            {members.map((m) => {
              const p = payers.find((x) => x.member === m.id);
              return (
                <label class="member-row">
                  <Avatar name={memberName(store, state, m.id)} />
                  <span class="grow">{nameOf(m.id)}</span>
                  <input name={`pay_${m.id}`} value={p && multi ? plain(p.amount, currency) : ""} inputmode="decimal" class="num" placeholder="0" />
                </label>
              );
            })}
          </div>
          <label class="switch-row">
            <span class="grow">{t("form.multiple")}</span>
            <input type="checkbox" name="multi" value="1" checked={multi} class="switch" />
          </label>
        </fieldset>

        <fieldset class="card stack only-shared">
          <legend class="card-title">{t("form.split")}</legend>
          <div class="segmented">
            {(["equal", "shares", "exact"] as const).map((x) => (
              <label class="seg">
                <input type="radio" name="split_mode" value={x} checked={x === mode} />
                <Icon d={icons.check} size={18} />
                <span>{t("form.split." + x)}</span>
              </label>
            ))}
          </div>
          <div class="split-rows">
            {members.map((m) => {
              const inSplit = parts.has(m.id) || (!entryId && !entry.split && !m.left);
              const val = parts.get(m.id);
              return (
                <div class="member-row">
                  <label class="grow check">
                    <input type="checkbox" name={`in_${m.id}`} value="1" checked={inSplit} />
                    <span>{nameOf(m.id)}</span>
                  </label>
                  <output class="split-preview"></output>
                  <input name={`share_${m.id}`} value={String(mode === "shares" && val ? val : 1)} inputmode="numeric" class="num split-shares" aria-label={t("form.split.shares")} />
                  <input
                    name={`exact_${m.id}`}
                    value={mode === "exact" && val !== undefined ? plain(val, currency) : ""}
                    inputmode="decimal"
                    class="num split-exact"
                    placeholder="0"
                    aria-label={t("form.amount")}
                  />
                </div>
              );
            })}
            <small class="split-left help"></small>
          </div>
        </fieldset>

        <div class="card stack">
          <label class="field only-shared">
            <span>{t("form.category")}</span>
            <select name="category">
              <option value="">{t("form.category.none")}</option>
              {cats.map((x) => (
                <option value={x.id} selected={x.id === entry.category}>
                  {x.emoji} {x.name}
                </option>
              ))}
              <option value="__new">+ {t("form.category.new")}</option>
            </select>
          </label>
          <div class="row new-category" hidden>
            <input name="cat_emoji" class="emoji-input" maxlength={8} placeholder="🏷️" aria-label="emoji" />
            <input name="cat_name" class="grow" maxlength={40} placeholder={t("form.category.new")} aria-label={t("form.category.new")} />
          </div>
          <label class="field">
            <span>
              {t("form.note")} ({t("optional")})
            </span>
            <textarea name="note" rows={2} maxlength={2000}>
              {entry.note ?? ""}
            </textarea>
          </label>
          <div class="photo-field stack-tight">
            <input type="hidden" name="photo" value={entry.photo ?? ""} />
            <div class="photo-preview">{entry.photo && <img src={`/api/photos/${entry.photo}`} alt="" />}</div>
            <div class="row wrap">
              <label class="btn tonal file-btn">
                <Icon d={icons.photo} size={18} /> {t("form.photo")}
                <input type="file" accept="image/*" class="photo-input" hidden />
              </label>
              <button type="button" class="btn text photo-remove" hidden={!entry.photo}>
                {t("form.photo.remove")}
              </button>
            </div>
          </div>
        </div>

        {((!entryId && !rule) || schedule) && (
          // A schedule is always open on its own form, and there it may repeat any kind of entry.
          <details class={schedule ? "card repeat" : "card repeat only-shared"} open={!!schedule}>
            <summary>
              <Icon d={icons.repeat} size={20} />
              <span class="grow">{t("form.repeat")}</span>
              <Icon d={icons.chevron} size={20} />
            </summary>
            <div class="stack">
              <div class="row">
                <label class="field repeat-n">
                  <span>{t("form.repeat.interval")}</span>
                  <input name="repeat_interval" value={String(schedule?.interval ?? 1)} inputmode="numeric" />
                </label>
                <label class="field grow">
                  <span>{t("form.repeat")}</span>
                  <select name="repeat">
                    {!schedule && <option value="">{t("form.repeat.none")}</option>}
                    {(["week", "month", "year"] as const).map((x) => (
                      <option value={x} selected={schedule?.every === x}>
                        {t("form.repeat." + x)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div class="stack-tight">
                <label class="check">
                  <input type="radio" name="repeat_mode" value="auto" checked={(schedule?.mode ?? "auto") === "auto"} /> {t("form.repeat.auto")}
                </label>
                <label class="check">
                  <input type="radio" name="repeat_mode" value="confirm" checked={schedule?.mode === "confirm"} /> {t("form.repeat.confirm")}
                </label>
              </div>
              <label class="field">
                <span>
                  {t("form.repeat.end")} ({t("optional")})
                </span>
                <input type="date" name="repeat_end" value={schedule?.end ?? ""} />
              </label>
            </div>
          </details>
        )}

        <div class="form-bar">
          <button class="btn filled wide" type="submit">
            <Icon d={icons.check} size={20} />
            {t("form.save")}
          </button>
        </div>
      </form>
    </Page>
  );
}

/** Reads the entry form into an Entry; throws with a readable message. */
function parseEntryForm(f: FormData, state: LedgerState, t: T) {
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const kind = s("kind") as Entry["kind"];
  if (!["expense", "income", "transfer", "payment"].includes(kind)) throw new Error(t("form.kind"));
  const currency = s("currency") || state.currency;
  if (!isCurrency(currency)) throw new Error(t("form.currency"));
  const amount = parseAmount(s("amount"), currency);
  if (!amount || amount <= 0) throw new Error(t("form.err.amount"));
  let rate: string | null = null;
  if (currency !== state.currency) {
    const r = s("rate").replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(r) || Number(r) <= 0) throw new Error(t("form.err.rate"));
    rate = r;
  }
  const date = s("date");
  if (!isDate(date)) throw new Error(t("form.date"));
  const members = state.members.map((m) => m.id);
  let payers: Entry["payers"];
  let split: Entry["split"];
  if (kind === "transfer" || kind === "payment") {
    const from = s("from");
    const to = s("to");
    if (!members.includes(from) || !members.includes(to) || from === to) throw new Error(t("form.err.fromto"));
    payers = [{ member: from, amount }];
    split = { mode: "exact", parts: [{ member: to, value: amount }] };
  } else {
    if (f.get("multi")) {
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
      const p = s("payer");
      if (!members.includes(p)) throw new Error(t("form.paidby"));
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
  let newCategory: { name: string; emoji: string } | null = null;
  if (category === "__new") {
    category = null;
    if (s("cat_name")) newCategory = { name: s("cat_name").slice(0, 40), emoji: s("cat_emoji") || "🏷️" };
  }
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
  return { entry, newCategory, repeat };
}
