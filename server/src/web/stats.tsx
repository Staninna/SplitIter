/** @jsxImportSource hono/jsx */
// Server-drawn charts for the stats tab, as the app draws them (StatsTab.kt): plain HTML and SVG,
// coloured by the theme tokens.

import type { Locale, T } from "../i18n";
import { format } from "../money";

/**
 * The app's Bar: a 10 px rounded bar on its track, `fraction` of the way. With `label`, the app's
 * LabelledBar: the label in a 112 px column at its end.
 */
export function StatBar({ fraction, tone, label }: { fraction: number; tone: "primary" | "tertiary"; label?: string }) {
  const pct = Math.max(0, Math.min(1, fraction)) * 100;
  const bar = (
    <span class="bar-track">
      {pct > 0 && <span class={`bar ${tone}`} style={`width:max(10px, ${pct.toFixed(1)}%)`}></span>}
    </span>
  );
  if (!label) return <span class="stat-bar">{bar}</span>;
  return (
    <span class="stat-bar labelled">
      {bar}
      <span class="bar-label">{label}</span>
    </span>
  );
}

/**
 * The app's MonthChart: a card with the highest month, up to twelve pill-topped columns on their
 * tracks (the highest in the tertiary colour), and the months under them.
 */
export function MonthChart({ rows, currency, locale, t }: { rows: { month: string; amount: number }[]; currency: string; locale: Locale; t: T }) {
  const shown = rows.slice(-12);
  const max = Math.max(1, ...shown.map((r) => r.amount));
  const monthName = (m: string) => new Date(m + "-15T12:00:00").toLocaleDateString(locale === "nl" ? "nl-NL" : "en-GB", { month: "short" });
  const label = shown.map((r) => `${r.month}: ${format(r.amount, currency, locale)}`).join(", ");
  return (
    <div class="month-chart">
      <p class="month-max">{t("stats.highest", { amount: format(max, currency, locale) })}</p>
      <div class="month-cols" role="img" aria-label={label}>
        {shown.map((r) => (
          <span class="month-slot">
            <span class="month-track">
              {r.amount > 0 && <span class={r.amount === max ? "month-col top" : "month-col"} style={`height:${((r.amount / max) * 100).toFixed(1)}%`}></span>}
            </span>
          </span>
        ))}
      </div>
      <div class="month-labels">
        {shown.map((r) => (
          <span>{monthName(r.month)}</span>
        ))}
      </div>
    </div>
  );
}
