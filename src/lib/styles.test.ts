import { test } from "node:test";
import assert from "node:assert/strict";
import { GLASS_PRESETS, GLASS_STYLES, STYLES, glassLook, rgb, tintOf } from "./styles.ts";
import type { Settings } from "../settings.ts";

test("glass styles are the ones with a tint", () => {
  assert.deepEqual(GLASS_STYLES, ["glass", "tinted", "midnight", "frost", "smoke", "accent"]);
  assert.equal(new Set(STYLES.map((s) => s.id)).size, STYLES.length);
});

test("rgb reads short and long hex and refuses the rest", () => {
  assert.deepEqual(rgb("#ff0000"), [1, 0, 0]);
  assert.deepEqual(rgb("#0f0"), [0, 1, 0]);
  assert.equal(rgb(""), null);
  assert.equal(rgb("red"), null);
});

test("the tint is the style's, the accent's, or the user's own colour", () => {
  const look = { color: "", accent: "#ff0000" };
  assert.deepEqual(tintOf("midnight", look), [0.04, 0.055, 0.12, 0.62]);
  assert.deepEqual(tintOf("accent", look), [1, 0, 0, 0.3]);
  // Own colour: the style keeps its strength, with a floor so it shows on a faint style.
  assert.deepEqual(tintOf("midnight", { ...look, color: "#00ff00" }), [0, 1, 0, 0.62]);
  assert.deepEqual(tintOf("glass", { ...look, color: "#00ff00" }), [0, 1, 0, 0.24]);
  // Not a glass style, or an unknown one: the plain glass tint.
  assert.deepEqual(tintOf("black", look), [1, 1, 1, 0.1]);
  assert.deepEqual(tintOf("nope", look), [1, 1, 1, 0.1]);
});

test("settings from before the glass controls draw as they did", () => {
  const old = { accent: "#ff453a" } as Settings;
  assert.deepEqual(glassLook(old), { refraction: 1, depth: 22, dispersion: 0.55, saturation: 1.35, shine: 1, frost: 0, color: "", image: "", accent: "#ff453a" });
});

test("presets touch only glass settings", () => {
  for (const p of GLASS_PRESETS) for (const k of Object.keys(p.set)) assert.match(k, /^glass_/);
});
