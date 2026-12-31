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

test("editing any displayed curve parameter promotes every A-F preset and keeps the other three values", () => {
  const staleCustomInputs = { ...example };
  custom.forEach((id, index) => { staleCustomInputs[id] = 50 + index; });

  for (const preset of ["A", "B", "C", "D", "E", "F"]) {
    const selected = changeInput(manifest, staleCustomInputs, play, preset);
    const selectedCurve = typeWellCurve(manifest, selected)!;
    for (const editedId of custom) {
      const editedValue = Number(selectedCurve.presetValues.get(editedId)) + 0.005;
      const changed = changeInput(manifest, selected, editedId, editedValue);
      assert.equal(changed[play], "G", `${preset}: ${editedId} promotes to Custom`);
      assert.equal(typeWellCurve(manifest, changed)?.presetValues.size, 0);
      for (const parameterId of custom) {
        assert.equal(
          changed[parameterId],
          parameterId === editedId ? editedValue : Number(selectedCurve.presetValues.get(parameterId)),
          `${preset}: ${parameterId} retains the displayed curve value`,
        );
      }
    }
  }
});

test("same displayed number does not promote a preset; blank and invalid drafts do", () => {
  const selected = changeInput(manifest, example, play, "A");
  const selectedCurve = typeWellCurve(manifest, selected)!;
  const parameterId = custom[0];
  const displayedValue = selectedCurve.presetValues.get(parameterId)!;
  const sameValue = changeInput(manifest, selected, parameterId, Number(displayedValue));
  assert.equal(sameValue, selected);
  assert.equal(sameValue[play], "A");

  for (const editedValue of [null, "0."] as const) {
    const changed = changeInput(manifest, selected, parameterId, editedValue);
    assert.equal(changed[play], "G");
    assert.equal(changed[parameterId], editedValue);
    for (const otherId of custom.filter((id) => id !== parameterId))
      assert.equal(changed[otherId], Number(selectedCurve.presetValues.get(otherId)));
    const fieldLabel = manifest.fields.find((field) => field.id === parameterId)!.label;
    const expectedError = editedValue === null ? `${fieldLabel} is required.` : `${fieldLabel} must be a number.`;
    assert.ok(validateInputs(changed, manifest, true).includes(expectedError));
  }
});

test("promoted preset parameters remain numeric for complete validation", () => {
  const selected = changeInput(manifest, example, play, "A");
  const promoted = changeInput(manifest, selected, custom[0], 0.42);
  const customFields = custom.map((id) => manifest.fields.find((field) => field.id === id)!);
  const validationErrors = validateInputs(promoted, manifest, true);

  assert.deepEqual(
    validationErrors.filter((error) => customFields.some((field) => error === `${field.label} must be a number.`)),
    [],
  );
  assert.ok(custom.every((id) => typeof promoted[id] === "number"));
});

test("repeated custom edits retain preset values copied during promotion", () => {
  const selected = changeInput(manifest, example, play, "D");
  const selectedCurve = typeWellCurve(manifest, selected)!;
  const firstId = custom[0];
  const secondId = custom[1];
  const firstEditedValue = 0.478;
  const secondEditedValue = 0.312;
  const promoted = changeInput(manifest, selected, firstId, firstEditedValue);
  const editedAgain = changeInput(manifest, promoted, secondId, secondEditedValue);

  assert.equal(editedAgain[play], "G");
  assert.equal(editedAgain[firstId], firstEditedValue);
  assert.equal(editedAgain[secondId], secondEditedValue);
  assert.equal(editedAgain[custom[2]], Number(selectedCurve.presetValues.get(custom[2])));
  assert.equal(editedAgain[custom[3]], Number(selectedCurve.presetValues.get(custom[3])));
});

test("editing an unrelated input does not promote the selected curve", () => {
  const selected = changeInput(manifest, example, play, "B");
  const unrelated = manifest.fields.find((field) => field.type === "number" && !custom.includes(field.id))!;
  const currentValue = selected[unrelated.id];
  const changedValue = typeof currentValue === "number" ? currentValue + 1 : 1;
  const changed = changeInput(manifest, selected, unrelated.id, changedValue);

  assert.equal(changed[play], "B");
  assert.equal(changed[unrelated.id], changedValue);
  assert.deepEqual(Array.from(typeWellCurve(manifest, changed)!.presetValues.values()), ["0.6", "0.325", "5", "0.2"]);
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
  const legacyPlay = legacy.fields[0].id;
  const legacyParameters = legacy.fields.filter((field) => field.id !== legacyPlay).map((field) => field.id);
  legacyInputs[legacyPlay] = "A";
  const legacyCurve = typeWellCurve(legacy, legacyInputs)!;
  assert.deepEqual(Array.from(legacyCurve.presetValues.values()), ["0.35", "0.275", "1", "0.2"]);

  const edited = changeInput(legacy, legacyInputs, legacyParameters[0], 0.44);
  assert.equal(edited[legacyPlay], "G");
  assert.equal(edited[legacyParameters[0]], 0.44);
  for (const parameterId of legacyParameters.slice(1))
    assert.equal(edited[parameterId], Number(legacyCurve.presetValues.get(parameterId)));
});
