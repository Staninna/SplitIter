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
  Money,
  MoneyPill,
  moneyTone,
  Notice,
  Page,
  SectionHeader,
  signedMoney,
} from "./layout";
import type { ShapeName } from "./shapes";
import { back, base, CURRENCIES, errMsg, Flash, NobodyToPick, qrSvg, tr, type WebCtx } from "./routes";
import { Bar, MonthChart } from "./stats";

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
    const q = c.req.query("tab") ?? "";
    const tab: Tab = (TABS as readonly string[]).includes(q) || q === "more" ? (q as Tab) : "entries";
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
      ) : tab === "activity" ? (
        <ActivityTab {...ctx} />
      ) : (
        <More c={c} state={state} t={t} locale={locale} />
      );

    // The hero: your balance here as the big number, with members, spending and a way to settle.
    const mine = bal.get(me.id) ?? 0;
    const count = state.members.filter((m) => !m.left).length;
    const spent = stats(store, state, locale).total;
    const actions = (
      <a class="icon-btn" href={`/l/${state.id}?tab=more`} aria-label={t("ledger.more")} title={t("ledger.more")}>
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
        fab={ro || tab !== "entries" ? null : { href: `/l/${state.id}/add`, label: t("ledger.addexpense") }}
      >
        <Flash c={c} />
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
          {!ro && settle(state).length > 0 && (
            <a class="btn hero-btn" href={`/l/${state.id}?tab=balances`}>
              {t("settle.title")}
              <Icon d={icons.arrowForward} size={18} />
            </a>
          )}
        </HeroCard>
        {tab !== "more" && <Tabs id={state.id} tab={tab} t={t} />}
        <div id="tab-body">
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
          {body}
        </div>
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
    const mine = e.voided ? 0 : (effects.get(me.id) ?? 0);
    const by = (id: string) => (id === "system" ? "SplitIter" : (store.user(id)?.name ?? "?"));
    const names = (ids: string[]) => ids.map((id) => memberName(store, state, id)).join(", ");
    const first = e.versions[0];
    const actions = ro ? null : e.voided ? (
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
        <form method="post" action={`/l/${state.id}/e/${e.id}/void`}>
          <button class="icon-btn" type="submit" aria-label={t("delete")} title={t("delete")} data-confirm={t("entry.delete.confirm")}>
            <Icon d={icons.delete} />
          </button>
        </form>
      </>
    );
    return c.html(
      <Page {...base(c)} title={webEntryTitle(c, state, e)} large nav="home" back={`/l/${state.id}`} ledger={state.id} actions={actions}>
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
            <span class="t-body-m">{t("entry.splitbetween", { names: names(v.split.parts.map((p) => p.member)) })}</span>
          )}
          <span class="hero-chips entry-chips">
            {cat && (
              <HeroChip>
                {cat.emoji} {cat.name}
              </HeroChip>
            )}
            {e.voided ? (
              <HeroChip>{t("entry.deleted")}</HeroChip>
            ) : (
              mine !== 0 && <MoneyPill text={t("entry.effectyou", { amount: signedMoney(mine, state.currency, locale) })} amount={mine} />
            )}
          </span>
        </HeroCard>
        {v.note && (
          <section class="card form-card">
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
          {state.members
            .filter((m) => effects.has(m.id))
            .map((m) => {
              const a = e.voided ? 0 : effects.get(m.id)!;
              return (
                <div class="list-item one-line">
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
                <span class="li-title t-title-s">{t("entry.versionof", { n: ver.version, name: by(ver.by) })}</span>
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
    return c.redirect(`/l/${state.id}?tab=recurring`, 303);
  });

  // ---- members, categories, settings ------------------------------------------------------------------
  app.post("/:id/members", async (c) => {
    const state = ledgerOr404(c);
    if (!state) return notFound(c);
    const f = await c.req.formData();
    const store = c.get("store");
    const userId = String(f.get("user") ?? "");
    const guest = String(f.get("guest") ?? "").trim();
    const to = `/l/${state.id}?tab=members`;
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
    const to = `/l/${state.id}?tab=members`;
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

/** What the line under an entry says: who paid, who received, or from whom to whom. */
function payerLine(x: TabCtx, e: EntryState): string {
  const { c, state, t, me } = x;
  const store = c.get("store");
  const v = current(e);
  if (e.voided) return t("entry.deleted");
  // An untitled payment or loan already reads "Anna to Bob"; say what kind it is instead.
  if (!v.title && (v.kind === "payment" || v.kind === "transfer")) return t("kind." + v.kind);
  if (v.kind === "transfer" || v.kind === "payment")
    return t("entry.fromto", { from: memberName(store, state, v.payers[0]?.member), to: memberName(store, state, v.split.parts[0]?.member) });
  if (v.payers.length > 1) return t("entry.paidby.many", { n: v.payers.length });
  const payer = v.payers[0].member;
  if (v.kind === "income") return payer === me ? t("entry.youreceived") : t("entry.received", { name: memberName(store, state, payer) });
  return payer === me ? t("entry.youpaid") : t("entry.paidby", { name: memberName(store, state, payer) });
}

function EntriesTab(x: TabCtx) {
  const { c, state, t, locale, me, ro } = x;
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
              <a class="btn filled" href={`/l/${state.id}/add?rule=${d.rule}&occurrence=${d.occurrence}`}>
                {t("due.add")}
              </a>
              <form method="post" action={`/l/${state.id}/due/skip`}>
                <input type="hidden" name="rule" value={d.rule} />
                <input type="hidden" name="occurrence" value={d.occurrence} />
                <button class="btn outlined" type="submit">
                  {t("skip")}
                </button>
              </form>
            </div>
          </div>
        </section>
      ))}
      {entries.length === 0 && <Empty icon={icons.receiptLong} title={t("entries.empty.title")} text={t("entries.empty")} />}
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
                    <span class="li-title">{webEntryTitle(c, state, e)}</span>
                    <span class="li-sub">{payerLine(x, e)}</span>
                  </span>
                  <span class="li-end">
                    <span class="li-amount">{format(v.amount, v.currency, locale)}</span>
                    {!e.voided &&
                      (mine === 0 ? (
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
  const name = ledgerName(store, state, c.get("user").id);
  const ibanOf = (mid: string) => {
    const m = state.members.find((y) => y.id === mid)!;
    return m.user ? (store.user(m.user)?.iban ?? null) : null;
  };
  const qrs = await Promise.all(
    transfers.map(async (y) => {
      const iban = ibanOf(y.to);
      if (!iban || state.currency !== "EUR") return { iban, qr: null };
      return { iban, qr: await qrSvg(epc(memberName(store, state, y.to), iban, y.amount, `SplitIter ${name}`)) };
    }),
  );
  // Said once below the cards: who can't get a QR code. Guests have no profile, so they don't count.
  const noIban = [...new Set(transfers.map((y) => y.to))].filter((mid) => {
    const m = state.members.find((y) => y.id === mid)!;
    return m.user && !ibanOf(mid);
  });
  const othersNoIban = noIban.filter((mid) => mid !== me).map((mid) => memberName(store, state, mid));
  const shown = state.members.filter((m) => !m.left || (bal.get(m.id) ?? 0) !== 0);
  return (
    <>
      <SectionHeader>{t("balances.title")}</SectionHeader>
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
      <SectionHeader>{t("settle.title")}</SectionHeader>
      {transfers.length === 0 ? (
        <Empty icon={icons.handshake} text={t("settle.square")} />
      ) : (
        <p class="settle-explain">{t("settle.help")}</p>
      )}
      {transfers.map((y, i) => {
        const text =
          y.from === me
            ? t("settle.youpay", { to: memberName(store, state, y.to) })
            : y.to === me
              ? t("settle.paysyou", { from: memberName(store, state, y.from) })
              : t("settle.pays", { from: memberName(store, state, y.from), to: memberName(store, state, y.to) });
        const iban = qrs[i].iban;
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
              {!ro && (
                <form method="post" action={`/l/${state.id}/settle`}>
                  <input type="hidden" name="from" value={y.from} />
                  <input type="hidden" name="to" value={y.to} />
                  <input type="hidden" name="amount" value={String(y.amount)} />
                  <button class="btn filled" type="submit">
                    <Icon d={icons.check} size={18} />
                    {t("settle.mark")}
                  </button>
                </form>
              )}
              {iban && (
                <button class="btn tonal" type="button" data-copy={iban} data-copied={t("copied")}>
                  <Icon d={icons.contentCopy} size={18} />
                  {t("copy")} IBAN
                </button>
              )}
              {qrs[i].qr && (
                <details class="qr-pop">
                  <summary class="icon-btn tonal" aria-label={t("settle.qr")} title={t("settle.qr")}>
                    <Icon d={icons.qrCode2} />
                  </summary>
                  <figure class="qr-fig">
                    <div class="qr" dangerouslySetInnerHTML={{ __html: qrs[i].qr! }} />
                    <figcaption class="help">{t("settle.qr")}</figcaption>
                  </figure>
                </details>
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
  const custom = range === "custom" || (!!toNow || (!!fromNow && !ranges.some((r) => r.from === fromNow)));
  const s = stats(store, state, locale, fromNow || undefined, toNow || undefined);
  const maxCat = Math.max(1, ...s.by_category.map((y) => y.amount));
  const maxMember = Math.max(1, ...s.by_member.map((y) => Math.max(y.paid, y.share)));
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
        <form method="get" action={`/l/${state.id}`} class="filters">
          <input type="hidden" name="tab" value="stats" />
          <input type="hidden" name="range" value="custom" />
          <label class="field">
            <span>{t("stats.from")}</span>
            <input type="date" name="from" value={fromNow} />
          </label>
          <label class="field">
            <span>{t("stats.to")}</span>
            <input type="date" name="to" value={toNow} />
          </label>
          <button class="btn tonal" type="submit">
            {t("stats.apply")}
          </button>
        </form>
      )}
      <section class="stat-total">
        <span class="t-label-l">{t("stats.spent")}</span>
        <span class="stat-amount">{format(s.total, s.currency, locale)}</span>
      </section>
      {s.total === 0 ? (
        <Empty icon={icons.inbox} text={t("stats.empty")} />
      ) : (
        <>
          <h2 class="section-title">{t("stats.percategory")}</h2>
          {s.by_category.map((y) => (
            <Bar label={`${y.emoji} ${y.name}`} amount={format(y.amount, s.currency, locale)} fraction={y.amount / maxCat} tone="primary" />
          ))}
          <h2 class="section-title">{t("stats.perperson")}</h2>
          <div class="legend">
            <span class="key primary"></span>
            {t("stats.key.paid")}
            <span class="key tertiary"></span>
            {t("stats.key.share")}
          </div>
          {s.by_member.map((y) => (
            <>
              <Bar label={memberName(store, state, y.member)} amount={t("stats.paid.amount", { amount: format(y.paid, s.currency, locale) })} fraction={y.paid / maxMember} tone="primary" />
              <Bar label="" amount={t("stats.share.amount", { amount: format(y.share, s.currency, locale) })} fraction={y.share / maxMember} tone="tertiary" />
            </>
          ))}
          {s.by_month.length > 1 && (
            <>
              <h2 class="section-title">{t("stats.permonth")}</h2>
              <MonthChart rows={s.by_month} currency={s.currency} locale={locale} t={t} />
            </>
          )}
        </>
      )}
    </>
  );
}

/** "Every month · Asks first", as the app's scheduleText. */
function scheduleText(t: T, r: { every: string; interval: number; mode: string }) {
  const every = t(r.interval === 1 ? `rule.every.${r.every}.one` : `rule.every.${r.every}`, { n: r.interval });
  return `${every} · ${t(r.mode === "auto" ? "rule.adds" : "rule.asks")}`;
}

function RecurringTab(x: TabCtx) {
  const { state, t, locale, ro } = x;
  const due = dueList(state);
  const day = today();
  const rules = [...state.rules.values()].sort((a, b) => Number(a.stopped) - Number(b.stopped));
  return (
    <>
      {!ro && (
        <div class="tab-action">
          <a class="btn tonal" href={`/l/${state.id}/rules/new`}>
            <Icon d={icons.add} />
            {t("rules.new")}
          </a>
        </div>
      )}
      {due.length > 0 && (
        <>
          <h2 class="section-title">{t("rules.due")}</h2>
          <div class="plain-list">
            {due.map((d) => (
              <div class="plain-item two-line">
                <span class="li-main">
                  <span class="li-title">{d.title}</span>
                  <span class="li-sub">{mediumDate(d.occurrence, locale)}</span>
                </span>
                {!ro && (
                  <form method="post" action={`/l/${state.id}/due/skip`}>
                    <input type="hidden" name="rule" value={d.rule} />
                    <input type="hidden" name="occurrence" value={d.occurrence} />
                    <button class="btn text" type="submit">
                      {t("skip")}
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      <h2 class="section-title">{t("rules.title")}</h2>
      {rules.length === 0 && <Empty icon={icons.inbox} text={t("rules.none")} />}
      <div class="plain-list">
        {rules.map((r) => {
          const next = nextOccurrence(r, day);
          const live = !ro && !r.stopped;
          return (
            <details class="plain-item three-line menu-row">
              <summary>
                <span class="lead">
                  <Icon d={icons.repeat} />
                </span>
                <span class="li-main">
                  <span class="li-title">{r.template.title || t("kind.transfer")}</span>
                  <span class="li-sub">
                    {format(r.template.amount, r.template.currency, locale)} · {scheduleText(t, r)}
                  </span>
                  <span class="li-sub">{r.stopped ? t("rule.stopped") : next ? t("rule.next", { date: mediumDate(next, locale) }) : t("rule.ended")}</span>
                </span>
                {live && (
                  <span class="icon-btn" aria-label={t("ledger.more")}>
                    <Icon d={icons.moreVert} />
                  </span>
                )}
              </summary>
              {live && (
                <div class="menu">
                  <a class="menu-item" href={`/l/${state.id}/rules/${r.id}/edit`}>
                    {t("edit")}
                  </a>
                  <form method="post" action={`/l/${state.id}/rules/${r.id}/stop`}>
                    <button class="menu-item" type="submit">
                      {t("stop")}
                    </button>
                  </form>
                </div>
              )}
            </details>
          );
        })}
      </div>
    </>
  );
}

function MembersTab(x: TabCtx) {
  const { c, state, t, locale, me, bal, ro } = x;
  const store = c.get("store");
  const u = c.get("user");
  const isGroup = state.kind === "group";
  // New people come from those you share a group with; members already here stay either way.
  const users = store.pickable(u.id);
  const memberUsers = new Set(state.members.filter((m) => m.user && !m.left).map((m) => m.user));
  const addable = users.filter((y) => !memberUsers.has(y.id));
  const linkable = users.filter((y) => !state.members.some((m) => m.user === y.id));
  return (
    <>
      {isGroup && !ro && (
        <details class="tab-action add-member">
          <summary class="btn tonal">
            <Icon d={icons.add} />
            {t("member.add")}
          </summary>
          <form method="post" action={`/l/${state.id}/members`} class="card stack">
            {users.length === 0 && <NobodyToPick t={t} />}
            {addable.length > 0 && (
              <label class="field">
                <span>{t("more.addmember")}</span>
                <select name="user">
                  <option value=""></option>
                  {addable.map((y) => (
                    <option value={y.id}>{y.name}</option>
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
        </details>
      )}
      <div class="plain-list">
        {state.members.map((m) => {
          const b = bal.get(m.id) ?? 0;
          const mname = memberName(store, state, m.id);
          const tags = [!m.user ? t("member.guest") : "", m.left ? t("member.left") : ""].filter(Boolean);
          const canRename = !m.user && !m.left;
          const canLeave = isGroup && !m.left;
          const menu = !ro && (canRename || canLeave || m.left);
          return (
            <details class={tags.length ? "plain-item two-line menu-row" : "plain-item menu-row"}>
              <summary>
                <span class="li-main">
                  <span class="li-title">{m.id === me ? t("member.you", { name: mname }) : mname}</span>
                  {tags.length > 0 && <span class="li-sub">{tags.join(" · ")}</span>}
                </span>
                {b !== 0 && <span class={`t-label-l ${moneyTone(b)}`}>{format(b, state.currency, locale)}</span>}
                {menu && (
                  <span class="icon-btn" aria-label={t("ledger.more")}>
                    <Icon d={icons.moreVert} />
                  </span>
                )}
              </summary>
              {menu && (
                <div class="menu stack">
                  {canRename && (
                    <form method="post" action={`/l/${state.id}/members/${m.id}`} class="row">
                      <input type="hidden" name="action" value="rename" />
                      <input name="name" value={m.name} class="grow" maxlength={60} aria-label={t("more.rename")} />
                      <button class="btn tonal" type="submit">
                        {t("more.rename")}
                      </button>
                    </form>
                  )}
                  {canRename && linkable.length === 0 && users.length === 0 && <NobodyToPick t={t} />}
                  {canRename && linkable.length > 0 && (
                    <form method="post" action={`/l/${state.id}/members/${m.id}`} class="row">
                      <input type="hidden" name="action" value="link" />
                      <select name="user" class="grow" aria-label={t("more.link")}>
                        {linkable.map((y) => (
                          <option value={y.id}>{y.name}</option>
                        ))}
                      </select>
                      <button class="btn tonal" type="submit">
                        <Icon d={icons.link} size={18} />
                        {t("more.link")}
                      </button>
                    </form>
                  )}
                  {(canLeave || (isGroup && m.left)) && (
                    <form method="post" action={`/l/${state.id}/members/${m.id}`} class="row">
                      <input type="hidden" name="action" value={m.left ? "rejoin" : "leave"} />
                      <button class="btn outlined" type="submit" disabled={!m.left && b !== 0}>
                        {m.left ? t("more.rejoin") : t("more.leave")}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </details>
          );
        })}
      </div>
      {isGroup && !ro && <p class="tab-help">{t("members.leave.help")}</p>}
    </>
  );
}

function ActivityTab(x: TabCtx) {
  const { c, state, t, locale } = x;
  const store = c.get("store");
  const evs = store.recentEvents(state.id, 200);
  if (evs.length === 0) return <Empty icon={icons.history} text={t("activity.none")} />;
  return (
    <ol class="list activity">
      {evs.map((ev) => {
        const author = ev.user === "system" ? "SplitIter" : (store.user(ev.user)?.name ?? "?");
        return (
          <li class="list-item">
            <Avatar name={author} size={40} />
            <span class="li-main">
              <span class="li-title plain wrap">{describe(store, state, ev, locale)}</span>
              <span class="li-sub">{mediumDateTime(ev.at, locale)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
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
  const closeTo = schedule ? `/l/${state.id}?tab=recurring` : entryId ? `/l/${state.id}/e/${entryId}` : `/l/${state.id}`;
  const fromM = isTransfer ? payers[0]?.member : me.id;
  // A new transfer starts from the equal split prefill, so only an exact split names the receiver.
  const toM = (isTransfer && entry.split?.mode === "exact" ? entry.split.parts[0]?.member : undefined) ?? members.find((m) => m.id !== me.id)?.id;
  const currencies = CURRENCIES.includes(state.currency) ? CURRENCIES : [state.currency, ...CURRENCIES];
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
                <span>{t("kind." + k)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div class="card form-card amount-card">
          <label class="amount-field">
            <span class="amount-label">{t("form.amount")}</span>
            <input name="amount" value={amountText} inputmode="decimal" required autocomplete="off" placeholder={locale === "nl" ? "0,00" : "0.00"} />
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
            <small class="supporting rate-note"></small>
          </div>
        </div>

        <div class="card form-card">
          <label class="field">
            <span>
              <span class="only-shared">{t("form.title")}</span>
              <span class="only-transfer">
                {t("form.title")} ({t("optional")})
              </span>
            </span>
            <input name="title" value={entry.title ?? ""} maxlength={200} />
          </label>
          <label class="field">
            <span>{schedule ? t("rule.start") : t("form.date")}</span>
            <input type="date" name="date" value={entry.date ?? today()} required />
          </label>
        </div>

        <fieldset class="card form-card only-transfer">
          <legend class="card-title">{t("form.from")}</legend>
          <div class="toggles">
            {members.map((m) => (
              <AvatarToggle name={memberName(store, state, m.id)} label={memberName(store, state, m.id)} input="radio" field="from" value={m.id} checked={m.id === fromM} />
            ))}
          </div>
        </fieldset>
        <fieldset class="card form-card only-transfer">
          <legend class="card-title">{t("form.to")}</legend>
          <div class="toggles">
            {members.map((m) => (
              <AvatarToggle name={memberName(store, state, m.id)} label={memberName(store, state, m.id)} input="radio" field="to" value={m.id} checked={m.id === toM} />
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
              <AvatarToggle
                name={memberName(store, state, m.id)}
                label={memberName(store, state, m.id)}
                input="checkbox"
                field="payer"
                value={m.id}
                checked={payers.some((p) => p.member === m.id)}
              />
            ))}
          </div>
          {/* Two or more payers: how much each paid. */}
          <div class="payer-multi stack-tight">
            {members.map((m) => {
              const p = payers.find((x) => x.member === m.id);
              return (
                <label class="field">
                  <span>{t("form.amountof", { name: memberName(store, state, m.id) })}</span>
                  <input name={`pay_${m.id}`} value={p && multi ? plain(p.amount, currency) : ""} inputmode="decimal" />
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset class="card form-card only-shared">
          <legend class="card-title">{t("form.split")}</legend>
          <div class="segmented">
            {(["equal", "shares", "exact"] as const).map((x) => (
              <label class="seg">
                <input type="radio" name="split_mode" value={x} checked={x === mode} />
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
                  <Avatar name={memberName(store, state, m.id)} size={40} />
                  <span class="grow member-name">{memberName(store, state, m.id)}</span>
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
                  <input type="checkbox" name={`in_${m.id}`} value="1" checked={inSplit} aria-label={memberName(store, state, m.id)} />
                </label>
              );
            })}
            <small class="split-left supporting"></small>
          </div>
        </fieldset>

        <div class="card form-card only-shared">
          <span class="field-label">{t("form.category")}</span>
          <div class="chips category-chips" role="radiogroup" aria-label={t("form.category")}>
            {cats.map((x) => (
              <label class="chip filter">
                <input type="radio" name="category" value={x.id} checked={x.id === entry.category} />
                <Icon d={icons.check} size={18} />
                <span>
                  {x.emoji} {x.name}
                </span>
              </label>
            ))}
            <label class="chip filter new">
              <input type="radio" name="category" value="__new" />
              <Icon d={icons.add} size={18} />
              <span>{t("form.category.new")}</span>
            </label>
          </div>
          <div class="row new-category">
            <input name="cat_emoji" class="emoji-input" maxlength={8} placeholder="🏷️" aria-label="emoji" />
            <input name="cat_name" class="grow" maxlength={40} placeholder={t("form.category.new")} aria-label={t("form.category.new")} />
          </div>
        </div>

        <div class="card form-card">
          <label class="field">
            <span>{t("form.note")}</span>
            <textarea name="note" rows={2} maxlength={2000}>
              {entry.note ?? ""}
            </textarea>
          </label>
          <div class="photo-field stack-tight">
            <input type="hidden" name="photo" value={entry.photo ?? ""} />
            <div class="photo-preview">{entry.photo && <img src={`/api/photos/${entry.photo}`} alt="" />}</div>
            <div class="row wrap">
              <label class="btn outlined file-btn">
                <Icon d={icons.photoLibrary} size={18} /> {t("form.photo")}
                <input type="file" accept="image/*" class="photo-input" hidden />
              </label>
              <button type="button" class="btn text photo-remove" hidden={!entry.photo}>
                <Icon d={icons.delete} size={18} />
                {t("form.photo.remove")}
              </button>
            </div>
          </div>
        </div>

        {((!entryId && !rule) || schedule) && (
          // A schedule is always open on its own form, and there it may repeat any kind of entry.
          <details class={schedule ? "card form-card repeat" : "card form-card repeat only-shared"} open={!!schedule}>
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
            <Icon d={icons.check} size={24} />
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
      if (!p) throw new Error(t("form.paidby"));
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
