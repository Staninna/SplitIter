/** @jsxImportSource hono/jsx */
// Server-drawn charts for the stats tab, as the app draws them (StatsTab.kt): plain HTML and SVG,
// coloured by the theme tokens.

import type { Locale, T } from "../i18n";
import { format } from "../money";

/** A horizontal bar with its label above and the amount at the end. */
export function Bar({ label, amount, fraction, tone }: { label: string; amount: string; fraction: number; tone: "primary" | "tertiary" }) {
  const pct = Math.max(0, Math.min(1, fraction)) * 100;
  return (
    <div class="bar-row">
      <div class="bar-head">
        <span class="bar-label">{label}</span>
        <span class="bar-amount">{amount}</span>
      </div>
      <div class="bar-track">
        {pct > 0 && <div class={`bar ${tone}`} style={`width:max(8px, ${pct.toFixed(1)}%)`}></div>}
      </div>
    </div>
  );
}

/** Columns per month for the last twelve, the month under each, and the highest month below. */
export function MonthChart({ rows, currency, locale, t }: { rows: { month: string; amount: number }[]; currency: string; locale: Locale; t: T }) {
  const shown = rows.slice(-12);
  const max = Math.max(1, ...shown.map((r) => r.amount));
  const w = 380;
  const h = 160;
  const slot = w / shown.length;
  const bw = slot * 0.6;
  const monthName = (m: string) => new Date(m + "-15T12:00:00").toLocaleDateString(locale === "nl" ? "nl-NL" : "en-GB", { month: "short" });
  const label = shown.map((r) => `${r.month}: ${format(r.amount, currency, locale)}`).join(", ");
  return (
    <div class="month-chart">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
        {shown.map((r, i) => {
          const bh = h * (r.amount / max);
          return <rect x={i * slot + (slot - bw) / 2} y={h - bh} width={bw} height={bh} rx={bw / 4} class="col" />;
        })}
      </svg>
      <div class="month-labels">
        {shown.map((r) => (
          <span>{monthName(r.month)}</span>
        ))}
      </div>
      <p class="month-max">{t("stats.highest", { amount: format(max, currency, locale) })}</p>
    </div>
  );
}
