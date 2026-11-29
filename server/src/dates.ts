// Calendar dates as "YYYY-MM-DD" strings, in the server's zone (TZ, Europe/Amsterdam in the image).

export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function today(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Local date of an ISO timestamp. */
export function dateOf(iso: string): string {
  return today(new Date(iso));
}

function parts(s: string): [number, number, number] {
  const [y, m, d] = s.split("-").map(Number);
  return [y, m, d];
}

function fmt(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export type Every = "week" | "month" | "year";

/** The n-th occurrence (n = 0 is start). Month and year steps keep the start's day, clamped. */
export function occurrence(start: string, every: Every, interval: number, n: number): string {
  const [y, m, d] = parts(start);
  if (every === "week") {
    const dt = new Date(Date.UTC(y, m - 1, d + 7 * interval * n));
    return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const months = every === "month" ? interval * n : 12 * interval * n;
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return fmt(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

/** Occurrences from `from` through `to` (inclusive), never before `start` or after `end`. */
export function occurrencesBetween(
  start: string,
  every: Every,
  interval: number,
  end: string | null,
  from: string,
  to: string,
  limit = 400,
): string[] {
  const out: string[] = [];
  for (let n = 0; n < 100000 && out.length < limit; n++) {
    const o = occurrence(start, every, interval, n);
    if (end && o > end) break;
    if (o > to) break;
    if (o >= from) out.push(o);
  }
  return out;
}

export function isOccurrence(start: string, every: Every, interval: number, date: string): boolean {
  for (let n = 0; n < 100000; n++) {
    const o = occurrence(start, every, interval, n);
    if (o === date) return true;
    if (o > date) return false;
  }
  return false;
}
