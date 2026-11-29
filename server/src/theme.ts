// Material 3 colour schemes from one seed colour: the default theme (written to tokens.css and
// Tokens.kt by tools/gen-tokens.ts) and the accent a signed-in device can pick under Me.

import {
  argbFromHex,
  hexFromArgb,
  Hct,
  MaterialDynamicColors as C,
  SchemeTonalSpot,
  TonalPalette,
} from "@material/material-color-utilities";

export const SEED = "#1E7A5F";
// Money colours: positive balances (you get money) and negative ones (you owe). They stay green
// whatever the accent, so money reads the same on every device.
export const POSITIVE_SEED = "#2E7D32";

export const roles: Record<string, (typeof C)["primary"]> = {
  primary: C.primary,
  onPrimary: C.onPrimary,
  primaryContainer: C.primaryContainer,
  onPrimaryContainer: C.onPrimaryContainer,
  inversePrimary: C.inversePrimary,
  secondary: C.secondary,
  onSecondary: C.onSecondary,
  secondaryContainer: C.secondaryContainer,
  onSecondaryContainer: C.onSecondaryContainer,
  tertiary: C.tertiary,
  onTertiary: C.onTertiary,
  tertiaryContainer: C.tertiaryContainer,
  onTertiaryContainer: C.onTertiaryContainer,
  background: C.background,
  onBackground: C.onBackground,
  surface: C.surface,
  onSurface: C.onSurface,
  surfaceVariant: C.surfaceVariant,
  onSurfaceVariant: C.onSurfaceVariant,
  surfaceTint: C.surfaceTint,
  inverseSurface: C.inverseSurface,
  inverseOnSurface: C.inverseOnSurface,
  error: C.error,
  onError: C.onError,
  errorContainer: C.errorContainer,
  onErrorContainer: C.onErrorContainer,
  outline: C.outline,
  outlineVariant: C.outlineVariant,
  scrim: C.scrim,
  surfaceBright: C.surfaceBright,
  surfaceContainer: C.surfaceContainer,
  surfaceContainerHigh: C.surfaceContainerHigh,
  surfaceContainerHighest: C.surfaceContainerHighest,
  surfaceContainerLow: C.surfaceContainerLow,
  surfaceContainerLowest: C.surfaceContainerLowest,
  surfaceDim: C.surfaceDim,
};

export type Palette = Record<string, string>;

/** Every colour role of the tonal-spot scheme for a seed ("#rrggbb"), plus the money colours. */
export function palette(seed: string, dark: boolean): Palette {
  const s = new SchemeTonalSpot(Hct.fromInt(argbFromHex(seed)), dark, 0);
  const out: Palette = {};
  for (const [name, role] of Object.entries(roles)) out[name] = hexFromArgb(role.getArgb(s));
  const pos = TonalPalette.fromInt(argbFromHex(POSITIVE_SEED));
  out.positive = hexFromArgb(pos.tone(dark ? 80 : 40));
  out.onPositive = hexFromArgb(pos.tone(dark ? 20 : 100));
  out.positiveContainer = hexFromArgb(pos.tone(dark ? 30 : 90));
  out.onPositiveContainer = hexFromArgb(pos.tone(dark ? 90 : 10));
  return out;
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

export const cssVars = (p: Palette) =>
  Object.entries(p)
    .map(([k, v]) => `  --md-${kebab(k)}: ${v};`)
    .join("\n");

/** A stylesheet with the light scheme on :root and the dark one under prefers-color-scheme. */
export function themeCss(seed: string, comment: string): string {
  return `/* ${comment} */
:root {
  color-scheme: light dark;
${cssVars(palette(seed, false))}
}
@media (prefers-color-scheme: dark) {
  :root {
${cssVars(palette(seed, true)).replace(/^/gm, "  ")}
  }
}
`;
}

/** An accent as stored and put in URLs: six lower-case hex digits, or null when it isn't one. */
export function normAccent(input: string | null | undefined): string | null {
  const s = String(input ?? "").trim().replace(/^#/, "").toLowerCase();
  return /^[0-9a-f]{6}$/.test(s) ? s : null;
}

const cache = new Map<string, string>();

/** The stylesheet served at /theme/<hex>.css; cached, since it only depends on the hex. */
export function accentCss(hex: string): string {
  let css = cache.get(hex);
  if (!css) {
    css = themeCss("#" + hex, `SplitIter accent #${hex}, made by server/src/theme.ts.`);
    if (cache.size > 200) cache.clear();
    cache.set(hex, css);
  }
  return css;
}

/** The surface colours for the theme-color meta, light and dark. */
export function surfaces(hex: string | null): { light: string; dark: string } {
  const key = hex ?? "";
  let s = surfaceCache.get(key);
  if (!s) {
    const seed = hex ? "#" + hex : SEED;
    s = { light: palette(seed, false).surface, dark: palette(seed, true).surface };
    if (surfaceCache.size > 200) surfaceCache.clear();
    surfaceCache.set(key, s);
  }
  return s;
}
const surfaceCache = new Map<string, { light: string; dark: string }>();
