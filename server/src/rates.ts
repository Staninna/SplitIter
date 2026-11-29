// ECB euro reference rates: fetched daily, cached in SQLite, crossed through EUR.

import type { Store } from "./store";

const DAILY = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const HIST90 = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";

/** Parses the ECB XML into date -> currency -> rate (units per 1 EUR). */
export function parseEcb(xml: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const dayRe = /<Cube time=['"](\d{4}-\d{2}-\d{2})['"]>([\s\S]*?)<\/Cube>/g;
  let m: RegExpExecArray | null;
  while ((m = dayRe.exec(xml))) {
    const rates = new Map<string, string>();
    const rateRe = /currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g;
    let r: RegExpExecArray | null;
    while ((r = rateRe.exec(m[2]))) rates.set(r[1], r[2]);
    out.set(m[1], rates);
  }
  return out;
}

export async function refreshRates(store: Store): Promise<number> {
  const have = (store.db.query("SELECT COUNT(*) AS n FROM rates").get() as any).n as number;
  const url = have > 0 ? DAILY : HIST90;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`ECB answered ${res.status}`);
  const parsed = parseEcb(await res.text());
  const ins = store.db.query("INSERT OR IGNORE INTO rates (date, currency, rate) VALUES (?, ?, ?)");
  let n = 0;
  store.db.transaction(() => {
    for (const [date, rates] of parsed) {
      ins.run(date, "EUR", "1");
      for (const [c, r] of rates) n += ins.run(date, c, r).changes;
    }
  })();
  return n;
}

/** Rate to convert 1 `from` into `to` on (or before) `date`, from the cache. */
export function rateFor(store: Store, from: string, to: string, date: string): { rate: string; date: string } | null {
  if (from === to) return { rate: "1", date };
  const row = store.db
    .query(
      `SELECT a.date AS date, a.rate AS fr, b.rate AS tr FROM rates a JOIN rates b ON a.date = b.date
       WHERE a.currency = ? AND b.currency = ? AND a.date <= ? ORDER BY a.date DESC LIMIT 1`,
    )
    .get(from, to, date) as any;
  // No ECB rate on or before that date (or a currency the ECB doesn't publish): the user types one.
  if (!row) return null;
  const rate = Number(row.tr) / Number(row.fr);
  return { rate: trimRate(rate), date: row.date };
}

export function trimRate(rate: number): string {
  // Six significant digits, no exponent, no trailing zeros.
  const digits = Math.max(0, 6 - Math.floor(Math.log10(Math.abs(rate))) - 1);
  return rate.toFixed(Math.min(digits, 12)).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}
