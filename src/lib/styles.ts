import type { Settings, Style, Theme } from "../settings";

/** One dock style. Adding one: an entry here, its `style-<id>` tokens in dock.css (and the card's in
 *  popup.css / panel.css when it isn't glass), the `Style` type in settings.ts, and, for a glass
 *  style, `is_glass` in src-tauri/src/settings.rs. */
export type StyleDef = {
  id: Style;
  name: string;
  /** CSS background for its button in Settings > Look. */
  swatch: string;
  /** Drawn as liquid glass, with this tint (r, g, b, strength; 0 to 1), or the user's accent colour. */
  glass?: [number, number, number, number] | "accent";
  /** Glass only: its blur next to the Blur setting (1 = as set). */
  blur?: number;
  /** Glass only: grain it always has, on top of the Frost setting. */
  frost?: number;
};

export const STYLES: StyleDef[] = [
  { id: "glass", name: "Liquid glass", swatch: "linear-gradient(135deg, rgba(255,255,255,.55), rgba(255,255,255,.12))", glass: [1, 1, 1, 0.1] },
  { id: "tinted", name: "Tinted", swatch: "linear-gradient(135deg, #8fb0ff, #4d6fd8)", glass: [0.47, 0.63, 1, 0.24] },
  { id: "midnight", name: "Midnight", swatch: "linear-gradient(135deg, #2a3150, #0a0e1e)", glass: [0.04, 0.055, 0.12, 0.62] },
  { id: "frost", name: "Frost", swatch: "linear-gradient(135deg, #ffffff, #cfd6e4)", glass: [0.95, 0.96, 1, 0.4], blur: 1.9, frost: 0.35 },
  { id: "smoke", name: "Smoke", swatch: "linear-gradient(135deg, #6b6e76, #26282d)", glass: [0.13, 0.135, 0.15, 0.46], blur: 1.3 },
  { id: "accent", name: "Accent", swatch: "linear-gradient(135deg, color-mix(in srgb, var(--accent, #0a84ff) 70%, #fff), var(--accent, #0a84ff))", glass: "accent" },
  { id: "black", name: "Black", swatch: "#0b0b0d" },
  { id: "graphite", name: "Graphite", swatch: "linear-gradient(180deg, #3a3c42, #2a2c31)" },
  { id: "white", name: "White", swatch: "#f7f7f8" },
  { id: "clear", name: "Clear", swatch: "repeating-conic-gradient(#555 0 25%, #333 0 50%) 0 0 / 10px 10px" },
];

export const styleDef = (id: string): StyleDef => STYLES.find((s) => s.id === id) ?? STYLES[0];

/** The dock styles drawn as liquid glass. */
export const GLASS_STYLES: string[] = STYLES.filter((s) => s.glass).map((s) => s.id);

/** How the glass is drawn: the Glass settings, as the shader takes them. */
export type GlassLook = {
  /** How far the rim bends what is behind it (1 = as designed, 0 = flat). */
  refraction: number;
  /** Width of the bending rim, CSS px. */
  depth: number;
  /** How far the colours split where the glass bends most (0 to 1). */
  dispersion: number;
  /** Colour strength of what shows through (1 = unchanged). */
  saturation: number;
  /** Strength of the light on the rim and the shade under it (1 = as designed). */
  shine: number;
  /** Grain, like sandblasted glass (0 to 1). */
  frost: number;
  /** "#rrggbb" to tint with instead of the style's own colour; "" for the style's. */
  color: string;
  /** File name of a picture of the user's own to show in the glass instead of the screen; "" for none. */
  image: string;
  accent: string;
};

/** Settings saved before these existed don't have them: each falls back to the look it had then. */
export const glassLook = (s: Settings): GlassLook => ({
  refraction: s.glass_refraction ?? 1,
  depth: s.glass_depth ?? 22,
  dispersion: s.glass_dispersion ?? 0.55,
  saturation: s.glass_saturation ?? 1.35,
  shine: s.glass_shine ?? 1,
  frost: s.glass_frost ?? 0,
  color: s.glass_color ?? "",
  image: s.glass_image ?? "",
  accent: s.accent,
});

/** "#rrggbb" or "#rgb" as 0-1 numbers, or null when it isn't one. */
export function rgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** The tint a style is drawn with (r, g, b, strength): the user's own colour when set, else the
 *  style's. A style that isn't glass gets the plain glass tint. */
export function tintOf(style: string, look: Pick<GlassLook, "color" | "accent">): [number, number, number, number] {
  const def = styleDef(style).glass;
  const own = def && def !== "accent" ? def : null;
  const custom = rgb(look.color);
  // A colour of one's own needs enough strength to show, even on a style whose tint is faint.
  if (custom) return [...custom, Math.max(own?.[3] ?? 0.3, 0.24)];
  if (def === "accent") return [...(rgb(look.accent) ?? [0.04, 0.52, 1]), 0.3];
  return own ?? [1, 1, 1, 0.1];
}

/** One-click settings for the Glass section. Each sets only the glass settings. */
export const GLASS_PRESETS: { name: string; hint: string; set: Partial<Settings> }[] = [
  { name: "Clear", hint: "thin and sharp", set: { glass_blur: 3, glass_tint: 0.3, glass_refraction: 1.2, glass_depth: 18, glass_dispersion: 0.4, glass_saturation: 1.2, glass_shine: 1, glass_frost: 0 } },
  { name: "Soft", hint: "the default", set: { glass_blur: 11, glass_tint: 0.5, glass_refraction: 1, glass_depth: 22, glass_dispersion: 0.55, glass_saturation: 1.35, glass_shine: 1, glass_frost: 0 } },
  { name: "Crystal", hint: "thick, bright rim", set: { glass_blur: 7, glass_tint: 0.4, glass_refraction: 1.7, glass_depth: 32, glass_dispersion: 0.7, glass_saturation: 1.5, glass_shine: 1.6, glass_frost: 0 } },
  { name: "Frosted", hint: "heavy blur and grain", set: { glass_blur: 24, glass_tint: 0.65, glass_refraction: 0.7, glass_depth: 20, glass_dispersion: 0.2, glass_saturation: 1.15, glass_shine: 0.8, glass_frost: 0.6 } },
  { name: "Prism", hint: "strong colour split", set: { glass_blur: 9, glass_tint: 0.45, glass_refraction: 1.5, glass_depth: 30, glass_dispersion: 1, glass_saturation: 1.7, glass_shine: 1.3, glass_frost: 0 } },
];

/** A Mac-like dock: a rounder, taller floating pill of quiet frosted glass with bare, larger icons. */
export const APPLE_PRESET: Partial<Settings> = {
  shape: "pill", style: "glass", accent: "#0a84ff", font: "inter", tile_fill: false,
  radius: 24, height: 58, margin: 8, icon_size: 38, magnify: 1.35,
  glass_tint: 0.55, glass_blur: 22, glass_refraction: 0.5, glass_depth: 16, glass_dispersion: 0.1,
  glass_saturation: 1.8, glass_shine: 0.8, glass_frost: 0, glass_color: "", glass_image: "",
};

/** The settings a theme keeps: the whole look of the glass and its colours, nothing about layout. */
export const THEME_KEYS = [
  "style", "accent", "radius", "font", "tile_fill",
  "glass_tint", "glass_blur", "glass_live", "glass_refraction", "glass_depth", "glass_dispersion",
  "glass_saturation", "glass_shine", "glass_frost", "glass_color", "glass_image",
] as const satisfies readonly (keyof Settings)[];

/** The current look, as a theme to save under `name`. */
export function themeFrom(s: Settings, name: string): Theme {
  const set: Record<string, unknown> = {};
  for (const k of THEME_KEYS) set[k] = s[k] ?? (k === "glass_image" || k === "glass_color" ? "" : undefined);
  return { id: `t${Date.now().toString(36)}`, name: name.trim().slice(0, 40) || "My theme", set: set as Partial<Settings> };
}

/** What applying a theme changes. Keys it doesn't know (a file edited by hand) are left out. */
export function themeSet(t: Theme): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const k of THEME_KEYS) if (t.set && k in t.set && (t.set as Record<string, unknown>)[k] != null) out[k] = (t.set as Record<string, unknown>)[k];
  if (typeof out.style === "string" && !STYLES.some((s) => s.id === out.style)) delete out.style;
  return out as Partial<Settings>;
}

/** Whether the look on screen is this theme's. */
export const themeOn = (s: Settings, t: Theme) => Object.entries(themeSet(t)).every(([k, v]) => (s as Record<string, unknown>)[k] === v);
