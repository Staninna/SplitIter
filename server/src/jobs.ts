// Background work: auto-adding recurring entries, the nightly backup, and ECB rates.

import { dueOccurrences } from "./domain";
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

export function startJobs(store: Store) {
  let lastBackup = store.setting("last_backup");
  const hourly = async () => {
    try {
      const n = runAutoRules(store);
      if (n) console.log(`added ${n} repeating entries`);
    } catch (e) {
      console.error("auto rules failed", e);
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
