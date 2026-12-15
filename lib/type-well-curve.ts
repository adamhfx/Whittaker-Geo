import referenceOverrides from "./model-reference-overrides.json";
import type { Field, InputValues, Manifest } from "./types";

const referenceId = "type-well-play-id-reference";
const legacyVersions = new Set(Object.keys(referenceOverrides.versions));
const curveColumns = new Map([
  ["custom hyperbolic b-factor", "bFactor"],
  ["custom annual decline", "annualDecline"],
  ["custom exponential crossover year", "crossoverYear"],
  ["custom exponential annual decline", "exponentialDecline"],
]);

export function typeWellCurve(manifest: Manifest, inputs: InputValues) {
  if (manifest.id !== referenceOverrides.calculatorId) return;

  const selector = manifest.fields.find((field) => field.type === "select" &&
    (field.referenceTable?.id === referenceId ||
      (legacyVersions.has(manifest.version) && field.label.toLowerCase() === "type-well play id")));
  if (!selector) return;

  const parameters = new Map<string, { field: Field; column: string }>();
  for (const field of manifest.fields) {
    const column = curveColumns.get(field.label.toLowerCase());
    if (column && field.group === selector.group && field.type === "number") {
      parameters.set(field.id, { field, column });
    }
  }
  if (parameters.size !== curveColumns.size ||
      new Set(Array.from(parameters.values(), ({ column }) => column)).size !== curveColumns.size) return;

  const playId = inputs[selector.id];
  const preset = typeof playId === "string" && /^[A-F]$/.test(playId) &&
    selector.options?.includes(playId);
  const reference = selector.referenceTable ?? referenceOverrides.tables[referenceId];
  const rows: Record<string, string>[] = reference.rows;
  const row = preset ? rows.find((item) => item.playId === playId) : undefined;
  const presetValues = new Map<string, string>();
  if (row) {
    for (const [id, { column }] of parameters) {
      const value = row[column];
      if (!value?.trim() || !Number.isFinite(Number(value))) return;
      presetValues.set(id, value);
    }
  }
  return { selector, playId, presetValues, parameters };
}

export function typeWellCalculationInputs(manifest: Manifest, inputs: InputValues): InputValues {
  const curve = typeWellCurve(manifest, inputs);
  if (!curve?.presetValues.size) return inputs;

  // A saved preset draft can have empty custom cells. Meet the workbook's
  // input requirements without changing the values stored for Play G.
  const values = { ...inputs };
  for (const [id, { field }] of curve.parameters) {
    if (values[id] == null || values[id] === "") values[id] = field.default;
  }
  return values;
}
