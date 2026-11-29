// Material 3 colour schemes: the default theme from one seed (written to tokens.css and Tokens.kt
// by tools/gen-tokens.ts), the accent an account can pick under Me, and the wallpaper colours a
// phone uploads for "system colours".

import {
  argbFromHex,
  hexFromArgb,
  Hct,
  MaterialDynamicColors as C,
  SchemeTonalSpot,
  TonalPalette,
} from "@material/material-color-utilities";
import type { Colour } from "./store";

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

/** The money colours, the same green in every theme. */
export function money(dark: boolean): Palette {
  const pos = TonalPalette.fromInt(argbFromHex(POSITIVE_SEED));
  return {
    positive: hexFromArgb(pos.tone(dark ? 80 : 40)),
    onPositive: hexFromArgb(pos.tone(dark ? 20 : 100)),
    positiveContainer: hexFromArgb(pos.tone(dark ? 30 : 90)),
    onPositiveContainer: hexFromArgb(pos.tone(dark ? 90 : 10)),
  };
}

/** Every colour role of the tonal-spot scheme for a seed ("#rrggbb"), plus the money colours. */
export function palette(seed: string, dark: boolean): Palette {
  const s = new SchemeTonalSpot(Hct.fromInt(argbFromHex(seed)), dark, 0);
  const out: Palette = {};
  for (const [name, role] of Object.entries(roles)) out[name] = hexFromArgb(role.getArgb(s));
  return { ...out, ...money(dark) };
}

/**
 * A role map a phone sent from its wallpaper scheme: every name in `roles`, each "#rrggbb", and
 * nothing else. Returns it with lower-case hex, or null when anything is off.
 */
export function checkRoles(input: unknown): Palette | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const entries = Object.entries(input as Record<string, unknown>);
  const names = Object.keys(roles);
  if (entries.length !== names.length) return null;
  const out: Palette = {};
  for (const [k, v] of entries) {
    if (!Object.hasOwn(roles, k) || typeof v !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v)) return null;
    out[k] = v.toLowerCase();
  }
  return names.every((n) => n in out) ? out : null;
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

export const cssVars = (p: Palette) =>
  Object.entries(p)
    .map(([k, v]) => `  --md-${kebab(k)}: ${v};`)
    .join("\n");

/** A stylesheet with the light roles on :root and the dark ones under prefers-color-scheme. */
export function sheetCss(light: Palette, dark: Palette, comment: string): string {
  return `/* ${comment} */
:root {
  color-scheme: light dark;
${cssVars(light)}
}
@media (prefers-color-scheme: dark) {
  :root {
${cssVars(dark).replace(/^/gm, "  ")}
  }
}
`;
}

/** The stylesheet of a seed colour's scheme. */
export function themeCss(seed: string, comment: string): string {
  return sheetCss(palette(seed, false), palette(seed, true), comment);
}

/** The stylesheet of wallpaper colours a phone uploaded, with the default money colours. */
export function systemCss(light: Palette, dark: Palette): string {
  return sheetCss({ ...light, ...money(false) }, { ...dark, ...money(true) }, "SplitIter system colours, uploaded by a phone.");
}

/** A short content hash, to put in a stylesheet's URL so a new palette never meets an old cache. */
export const cssHash = (css: string) => new Bun.CryptoHasher("sha256").update(css).digest("hex").slice(0, 12);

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

/**
 * What a page links for an account's colour: the stylesheet after tokens.css (none for the
 * default) and the surfaces for the theme-color meta.
 */
export function pageTheme(colour: Colour): { href: string | null; light: string; dark: string } {
  if (colour.mode === "seed") return { href: `/theme/${colour.accent}.css`, ...surfaces(colour.accent) };
  if (colour.mode === "system")
    return {
      href: `/theme/system.css?v=${cssHash(systemCss(colour.light, colour.dark))}`,
      light: colour.light.surface,
      dark: colour.dark.surface,
    };
  return { href: null, ...surfaces(null) };
}

/** The surface colours of a seed's scheme for the theme-color meta, light and dark. */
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
