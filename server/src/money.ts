// Money helpers. Every amount is an integer in the currency's minor units.

const currencies = new Set(Intl.supportedValuesOf("currency"));

export function isCurrency(code: unknown): code is string {
  return typeof code === "string" && /^[A-Z]{3}$/.test(code) && currencies.has(code);
}

const digitsCache = new Map<string, number>();
export function digits(currency: string): number {
  let d = digitsCache.get(currency);
  if (d === undefined) {
    d = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
    digitsCache.set(currency, d);
  }
  return d;
}

/**
 * Splits `total` over `weights` with the largest remainder method. Everyone gets the floor of
 * their exact share; the leftover units go to the largest fractional remainders, ties broken by
 * position (callers pass weights in ledger member order). Weights are non-negative integers with
 * a positive sum. The result always sums to `total`.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error("allocate: weights must have a positive sum");
  const T = BigInt(total);
  const W = BigInt(sum);
  const out: bigint[] = [];
  const rem: { i: number; r: bigint }[] = [];
  let given = 0n;
  weights.forEach((w, i) => {
    const num = T * BigInt(w);
    // Floor division that also works for negative totals.
    let q = num / W;
    let r = num % W;
    if (r < 0n) {
      q -= 1n;
      r += W;
    }
    out.push(q);
    given += q;
    rem.push({ i, r });
  });
  let left = T - given;
  rem.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; left > 0n; k++, left--) out[rem[k % rem.length].i] += 1n;
  return out.map(Number);
}

/** Converts `amount` minor units of `from` into minor units of `to` at `rate` (to per one from). */
export function convert(amount: number, from: string, to: string, rate: string | null): number {
  if (from === to) return amount;
  if (rate === null) throw new Error("convert: missing rate");
  const shift = digits(to) - digits(from);
  return Math.round(amount * Number(rate) * 10 ** shift);
}

/**
 * "€ 12.50", "CHF 96.00", "-€ 3.00" in English and "€ 12,50" in Dutch: always a no-break space
 * between the currency and the number, as the app writes it too.
 */
export function format(amount: number, currency: string, locale = "en"): string {
  const d = digits(currency);
  const parts = new Intl.NumberFormat(locale === "nl" ? "nl-NL" : "en-IE", {
    style: "currency",
    currency,
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  }).formatToParts(amount / 10 ** d);
  return spaced(parts);
}

const NUMBER = new Set(["integer", "group", "decimal", "fraction", "minusSign", "plusSign"]);

/** Joins number parts with a no-break space where the currency touches the number. */
export function spaced(parts: Intl.NumberFormatPart[]): string {
  let out = "";
  parts.forEach((p, i) => {
    out += p.value;
    const next = parts[i + 1];
    if (!next) return;
    const touch = (p.type === "currency" && NUMBER.has(next.type)) || (NUMBER.has(p.type) && p.type !== "minusSign" && next.type === "currency");
    if (touch) out += "\u00a0";
  });
  return out;
}

/** Parses a typed amount ("12,50", "12.5", "1.234,56", "1,234.56") into minor units, or null. */
export function parseAmount(input: string, currency: string): number | null {
  let s = input.trim().replace(/[\s€$£¥]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let decimalSep: string | null = null;
  if (lastComma >= 0 && lastDot >= 0) decimalSep = lastComma > lastDot ? "," : ".";
  else if (lastComma >= 0 || lastDot >= 0) {
    // One kind of separator: three digits after the last one means thousands ("1.234"),
    // anything else is the decimal mark ("12,5", "12.50").
    const sep = lastComma >= 0 ? "," : ".";
    const count = s.split(sep).length - 1;
    decimalSep = count === 1 && s.length - s.lastIndexOf(sep) - 1 !== 3 ? sep : null;
  }
  let intPart = s;
  let frac = "";
  if (decimalSep) {
    const i = s.lastIndexOf(decimalSep);
    intPart = s.slice(0, i);
    frac = s.slice(i + 1);
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(frac) || (!intPart && !frac)) return null;
  const d = digits(currency);
  if (frac.length > d) return null;
  const value = Number(intPart || "0") * 10 ** d + Number((frac + "0".repeat(d)).slice(0, d) || "0");
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Formats minor units as a plain decimal for form inputs, as the person would type it: "12.50", or
 * "12,50" in Dutch (the app's Money.toInput). parseAmount reads both.
 */
export function plain(amount: number, currency: string, locale?: string): string {
  const d = digits(currency);
  if (d === 0) return String(amount);
  const sign = amount < 0 ? "-" : "";
  const a = Math.abs(amount);
  return `${sign}${Math.floor(a / 10 ** d)}${locale === "nl" ? "," : "."}${String(a % 10 ** d).padStart(d, "0")}`;
}
