/** @jsxImportSource hono/jsx */
// Server-drawn charts for the stats tab: plain SVG and HTML, coloured by the theme tokens.

import type { Locale } from "../i18n";
import { format } from "../money";

/** Horizontal bars, one per row; `extra` draws a second, thinner bar under it. */
export function BarList({
  rows,
  currency,
  locale,
  legend,
}: {
  rows: { label: string; value: number; extra?: number }[];
  currency: string;
  locale: Locale;
  legend?: [string, string];
}) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.extra ?? 0)));
  return (
    <div class="bars">
      {legend && (
        <div class="legend small muted">
          <span class="key primary"></span> {legend[0]} <span class="key tertiary"></span> {legend[1]}
        </div>
      )}
      {rows.map((r) => (
        <div class="bar-row">
          <div class="bar-head">
            <span class="bar-label">{r.label}</span>
            <span class="amount">{format(r.value, currency, locale)}</span>
          </div>
          <div class="bar-track">
            <div class="bar primary" style={`width:${((r.value / max) * 100).toFixed(1)}%`}></div>
          </div>
          {r.extra !== undefined && (
            <div class="bar-track thin" title={format(r.extra, currency, locale)}>
              <div class="bar tertiary" style={`width:${((r.extra / max) * 100).toFixed(1)}%`}></div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Columns per month, with the amount on hover and the month under each column. */
export function MonthChart({ rows, currency, locale }: { rows: { month: string; amount: number }[]; currency: string; locale: Locale }) {
  const shown = rows.slice(-12);
  const max = Math.max(1, ...shown.map((r) => r.amount));
  const w = 320;
  const h = 160;
  const pad = 22;
  const gap = 6;
  // Columns stay slim when there are few months, and the group sits in the middle.
  const bw = Math.min(40, Math.max(8, (w - gap * (shown.length - 1)) / Math.max(1, shown.length)));
  const x0 = (w - (bw * shown.length + gap * (shown.length - 1))) / 2;
  const monthName = (m: string) =>
    new Date(m + "-15T12:00:00").toLocaleDateString(locale === "nl" ? "nl-NL" : "en-GB", { month: "short" });
  return (
    <svg class="month-chart" viewBox={`0 0 ${w} ${h + pad}`} role="img" aria-label="months">
      {shown.map((r, i) => {
        const bh = Math.max(3, (r.amount / max) * (h - 8));
        const x = x0 + i * (bw + gap);
        return (
          <g>
            <title>{`${monthName(r.month)} ${r.month.slice(0, 4)}: ${format(r.amount, currency, locale)}`}</title>
            <rect x={x} y={h - bh} width={bw} height={bh} rx={Math.min(10, bw / 2)} class="col" />
            <text x={x + bw / 2} y={h + 15} text-anchor="middle" class="col-label">
              {monthName(r.month)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
