// Background work: auto-adding recurring entries, reminding and confirming repayments, the nightly
// backup, and ECB rates.

import { CONFIRM_DAYS, dueOccurrences, REMIND_DAYS, requestStatus } from "./domain";
import { today } from "./dates";
import { refreshRates } from "./rates";
import { derivedId, type Store } from "./store";

/** Appends every due occurrence of every auto rule. Safe to run any number of times. */
export function runAutoRules(store: Store, day = today()): number {
  let added = 0;
  for (const state of store.ledgers.values()) {
    if (state.archived || state.deleted) continue;
    for (const r of state.rules.values()) {
      if (r.mode !== "auto") continue;
      for (const o of dueOccurrences(r, day)) {
        const entryId = derivedId(`entry:${r.id}:${o}`);
        try {
          store.append(
            state.id,
            {
              id: derivedId(`event:${r.id}:${o}`),
              type: "entry.created",
              data: { ...r.template, id: entryId, date: o, rule: r.id, occurrence: o },
            },
            "system",
            { system: true },
          );
          added++;
        } catch (e) {
          // A member in the template may have left; the rule then waits until someone fixes it.
          console.error(`auto rule ${r.id} for ${o} failed:`, (e as Error).message);
        }
      }
    }
  }
  return added;
}

/**
 * The one reminder for a pay-back request still open after 3 days, and "Received" for a repayment
 * its receiver left unanswered for 7 days. Both are events from the server, appended once (their
 * IDs come from what they answer). Safe to run any number of times.
 */
export function runPaymentJobs(store: Store, now = Date.now()): { reminded: number; confirmed: number } {
  const days = (at: string) => (now - Date.parse(at)) / 86_400_000;
  let reminded = 0;
  let confirmed = 0;
  for (const state of store.ledgers.values()) {
    if (state.deleted) continue;
    const run = (id: string, type: string, data: object) => {
      try {
        store.append(state.id, { id, type, data }, "system", { system: true });
        return true;
      } catch (e) {
        console.error(`${type} in ${state.id} failed:`, (e as Error).message);
        return false;
      }
    };
    for (const e of [...state.entries.values()]) {
      if (e.waiting && !e.voided && e.waitingSince && days(e.waitingSince) >= CONFIRM_DAYS) {
        if (run(derivedId(`confirm:${e.id}:${e.waitingSince}`), "settlement.confirmed", { id: e.id })) confirmed++;
      }
    }
    // An archived ledger is read-only: nobody is nudged to pay into it.
    if (state.archived) continue;
    for (const r of [...state.requests.values()]) {
      if (!r.reminded && requestStatus(state, r) === "open" && days(r.at) >= REMIND_DAYS) {
        if (run(derivedId(`remind:${r.id}`), "payment.reminded", { id: r.id })) reminded++;
      }
    }
  }
  return { reminded, confirmed };
}

export function startJobs(store: Store) {
  let lastBackup = store.setting("last_backup");
  const hourly = async () => {
    try {
      const n = runAutoRules(store);
      if (n) console.log(`added ${n} repeating entries`);
    } catch (e) {
      console.error("auto rules failed", e);
    }
    try {
      const p = runPaymentJobs(store);
      if (p.reminded || p.confirmed) console.log(`reminded ${p.reminded} requests, confirmed ${p.confirmed} repayments`);
    } catch (e) {
      console.error("payment jobs failed", e);
    }
    const d = new Date();
    const day = today(d);
    if (d.getHours() >= 3 && lastBackup !== day) {
      try {
        const file = store.backup(day);
        lastBackup = day;
        store.setSetting("last_backup", day);
        console.log("backup written", file);
      } catch (e) {
        console.error("backup failed", e);
      }
    }
    try {
      await refreshRates(store);
    } catch (e) {
      console.error("ECB rates failed:", (e as Error).message);
    }
  };
  void hourly();
  // Every 15 minutes is cheap and catches the 03:00 backup and the ECB's afternoon update in time.
  setInterval(hourly, 15 * 60_000);
}
