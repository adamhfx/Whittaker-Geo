import assert from "node:assert/strict";
import test from "node:test";
import { previewManifest } from "../app/preview/manifest";
import { changeInput } from "../lib/input-options";
import { typeWellCalculationInputs, typeWellCurve } from "../lib/type-well-curve";
import type { Manifest } from "../lib/types";
import { initialInputs, validateInputs } from "../lib/validation";

const manifest = previewManifest as unknown as Manifest;
const example = initialInputs(manifest, "example");
const curve = typeWellCurve(manifest, example)!;
const play = curve.selector.id;
const custom = Array.from(curve.parameters.keys());

test("all six presets display the workbook curve without replacing custom values", () => {
  const overrides = { ...example, [custom[1]]: 0.35 };
  const presets = {
    A: ["0.35", "0.275", "1", "0.2"],
    B: ["0.6", "0.325", "5", "0.2"],
    C: ["0.3", "0.5", "7", "0.15"],
    D: ["0.45", "0.3", "5", "0.2"],
    E: ["0.85", "0.5", "2", "0.2"],
    F: ["0.9", "0.75", "2", "0.2"],
  };

  for (const [preset, values] of Object.entries(presets)) {
    const selected = changeInput(manifest, overrides, play, preset);
    assert.deepEqual(custom.map((id) => typeWellCurve(manifest, selected)?.presetValues.get(id)), values);
    const switchedBack = changeInput(manifest, selected, play, "G");
    assert.equal(typeWellCurve(manifest, switchedBack)?.presetValues.size, 0);
    assert.equal(switchedBack[custom[1]], 0.35);
  }
});

test("saved presets can run with blank custom inputs that remain required for G", () => {
  const stored = manifest;
  const inputs = { ...example, [play]: "A", [custom[1]]: null };
  const defaults = typeWellCalculationInputs(stored, inputs);
  const requireDecline = (errors: string[]) => errors.includes("Custom annual decline is required.");
  assert.equal(defaults[custom[1]], 0.25);
  assert.equal(inputs[custom[1]], null);
  assert.equal(requireDecline(validateInputs(inputs, stored, true)), false);
  assert.equal(requireDecline(validateInputs({ ...inputs, [play]: "G" }, stored, true)), true);
});

test("older saved model versions retain their reference fallback", () => {
  const legacy = {
    ...manifest,
    version: "2.1.0-candidate.1",
    fields: manifest.fields.filter(field => field.id === play || custom.includes(field.id)).map((field, index) => ({
      ...field,
      id: `state-rent@2.1.0-candidate.1:ui!h${17 + index}`,
      referenceTable: undefined,
    })),
  };
  const legacyInputs = initialInputs(legacy, "example");
  legacyInputs[legacy.fields[0].id] = "A";
  assert.deepEqual(Array.from(typeWellCurve(legacy, legacyInputs)!.presetValues.values()), ["0.35", "0.275", "1", "0.2"]);
});
