import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createDocument, loadBundle } from "./harness.mjs";
import { persistentPlan } from "../lib/reasoning.js";

const bundle = fileURLToPath(new URL("../lib/client.js", import.meta.url));
const client = () => loadBundle(bundle, createDocument()).plugin.__internals;
const levels = (...ids) => ids.map(id => ({ id, name: id }));

test("Only the route preference can turn Persistent on", () => {
  const { normalizeSettings, writeSettings, readSettings } = client();
  const old = normalizeSettings({ v: 3, persistent: true, goalLink: true });
  assert.equal(old.studio, false);
  assert.equal(old.carryEffort, false);
  assert.equal(old.wheelTrack, false);
  writeSettings({ studio: true, goalLink: true, persistent: true, holdMs: 600, pullDistance: 50 });
  assert.equal(readSettings().studio, true);
  for (const key of ["persistent", "goalLink", "holdMs", "pullDistance"]) {
    assert.equal(Object.hasOwn(readSettings(), key), false, key);
  }
  writeSettings({ studio: false });
  assert.equal(readSettings().studio, false);
});

test("Import appearance from the original slider without inheriting its Goal or detent controls", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const legacy = "dsh-codex-effort-slider.settings";
  const local = "dsh-codex-model-selector.settings";
  const store = new Map([[legacy, JSON.stringify({
    v: 4, studio: true, goalLink: true, carryEffort: true, wheelTrack: true, persistent: true, endColor: "#314159",
  })]]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  try {
    const c = client();
    const imported = c.readSettings();
    assert.equal(imported.endColor, "#314159");
    assert.equal(imported.carryEffort, false);
    assert.equal(imported.studio, false);
    assert.equal(imported.wheelTrack, false);
    assert.equal(imported.goalLink, undefined);
    c.writeSettings({ studio: true, wheelTrack: true });
    assert.equal(JSON.parse(store.get(local)).studio, true);
    assert.equal(JSON.parse(store.get(legacy)).goalLink, true);
    const own = client().readSettings();
    assert.equal(own.studio, true);
    assert.equal(own.wheelTrack, true);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});

test("Current palette survives migration and enhanced rendering", () => {
  const { normalizeSettings, studioColor } = client();
  const defaults = normalizeSettings({ v: 3 });
  assert.deepEqual([defaults.midColor, defaults.endColor], ["#9333ea", "#4c1d95"]);
  const old = { v: 3, startColor: "#4d93f8", midColor: "#9333ea", endColor: "#4c1d95" };
  for (const override of [{}, { customPalette: true }, { endColor: "#123456" }, { startColor: "#36bfd6" }]) {
    const input = { ...old, ...override };
    const saved = normalizeSettings(input);
    for (const key of ["startColor", "midColor", "endColor"]) assert.equal(saved[key], input[key]);
  }
  const palette = { ...defaults, midColor: "#a14af2", endColor: "#6123be" };
  const steps = levels("off", "low", "high", "max");
  assert.deepEqual(steps.map((_, i) => studioColor(steps, i, palette)), ["", "#4d93f8", "#a14af2", "#6123be"]);
  assert.equal(studioColor(steps.slice(1), 2, palette), "#6123be");
  assert.equal(studioColor(steps.slice(-1), 0, palette), "#6123be");
});

test("Enhanced effects accept supported styles and constrain malformed preferences", () => {
  const { normalizeSettings } = client();
  for (const style of ["classic", "native", "ring", "cloud"]) {
    assert.equal(normalizeSettings({ particleStyle: style }).particleStyle, style);
  }
  const saved = normalizeSettings({ studio: "true", orbitSpeed: 400, persistentColor: "#ABCDEF", particleStyle: "bad" });
  assert.equal(saved.studio, false);
  assert.equal(saved.orbitSpeed, 3);
  assert.equal(saved.persistentColor, "#abcdef");
  assert.equal(saved.particleStyle, "native");
});

test("The ∞ detent uses the gap midpoint with hysteresis at both renderer scales", () => {
  const { atPersistentStop } = client();
  for (const scale of [1, 1.5]) {
    const hit = (x, wasOn) => atPersistentStop(x * scale, 286 * scale, 322 * scale, wasOn);
    assert.equal(hit(300), false);
    assert.equal(hit(304), true);
    assert.equal(hit(305, false), false);
    assert.equal(hit(307, false), true);
    assert.equal(hit(303, true), true);
    assert.equal(hit(301, true), false);
  }
});

test("The highest manual stop matches the host for reordered, custom, and single-level catalogs", () => {
  const { manualLevels } = client();
  for (const ids of [
    ["high", "low", "medium"], ["high", "private", "MAX", "off"], ["Xhigh", "high", "auto", "expert"],
    ["high"], ["max", "vendor", "off"], ["ultra", "MAX", "xhigh", "extra_high"], ["mid", "medium", "low"],
  ]) {
    const efforts = Object.freeze(levels(...ids));
    const route = { provider: "provider", model: "auto/gpt-5" };
    const snapshot = { models: { getModel: () => ({ api: "openai-responses" }) } };
    const adapter = { modelInfo: () => ({ reasoning: { efforts } }) };
    const plan = persistentPlan(adapter, snapshot, route);
    assert.equal(plan.effort, manualLevels(efforts).at(-1).id);
    assert.deepEqual(efforts.map(e => e.id), ids);
  }
});
