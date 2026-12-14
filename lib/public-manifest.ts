import { modelGuide } from "./model-guide";
import type { FieldReferenceTable, HelpNote, Manifest } from "./types";
import modelReferenceOverrides from "./model-reference-overrides.json";

function help(note: HelpNote | undefined) {
  return note && typeof note.title === "string" && typeof note.body === "string"
    ? { title: note.title, body: note.body } : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function referenceTable(value: unknown): FieldReferenceTable | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value.id)
    || typeof value.title !== "string" || value.title.length > 120
    || (value.description !== undefined && (typeof value.description !== "string" || value.description.length > 300))
    || !Array.isArray(value.columns) || value.columns.length === 0 || value.columns.length > 12
    || !Array.isArray(value.rows) || value.rows.length === 0 || value.rows.length > 20) return undefined;

  const columns: FieldReferenceTable["columns"] = [];
  for (const column of value.columns) {
    if (!isRecord(column) || typeof column.key !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(column.key)
      || typeof column.label !== "string" || column.label.length > 80) return undefined;
    columns.push({ key: column.key, label: column.label });
  }

  const rows: FieldReferenceTable["rows"] = [];
  for (const candidate of value.rows) {
    if (!isRecord(candidate)) return undefined;
    const row: Record<string, string> = {};
    for (const column of columns) {
      const cell = candidate[column.key];
      if (typeof cell !== "string" || cell.length > 500) return undefined;
      row[column.key] = cell;
    }
    rows.push(row);
  }

  return {
    id: value.id,
    title: value.title,
    ...(typeof value.description === "string" ? { description: value.description } : {}),
    columns,
    rows,
  };
}

function fieldReferenceTable(
  manifestId: string,
  version: string,
  fieldId: string,
  source: unknown,
) {
  const referenceOverrides = modelReferenceOverrides.versions as Record<string, Record<string, string>>;
  const referenceTables = modelReferenceOverrides.tables as Record<string, FieldReferenceTable>;
  const fieldAddress = fieldId.slice(fieldId.lastIndexOf(":") + 1);
  const overrideId = manifestId === modelReferenceOverrides.calculatorId
    ? referenceOverrides[version]?.[fieldAddress]
    : undefined;
  const reference = overrideId ? referenceTables[overrideId] : source;
  return referenceTable(reference);
}

// Source workbooks, formulas, runtime mappings and review records stay private.
export function publicManifest(manifest: Manifest) {
  const fields = manifest.fields.map((field) => {
    const { id, label, unit, group, type, default: defaultValue, required,
      blankOnNew, options, year, scheduleRow, min, max, exclusiveMin, exclusiveMax, integer, role, dependsOn, optionsByDependencyValue, optionLabels, radioGroup, referenceTable: sourceReferenceTable } = field;
    const note = help(modelGuide(manifest.id, manifest.version, "fields", field.id, field.help));
    const reference = fieldReferenceTable(manifest.id, manifest.version, field.id, sourceReferenceTable);
    return { id, label, unit, group, type, default: defaultValue, required, blankOnNew,
      ...(options ? { options } : {}), ...(year !== undefined ? { year } : {}),
      ...(scheduleRow !== undefined ? { scheduleRow } : {}),
      ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}),
      ...(exclusiveMin !== undefined ? { exclusiveMin } : {}),
      ...(exclusiveMax !== undefined ? { exclusiveMax } : {}),
      ...(integer !== undefined ? { integer } : {}), ...(note ? { help: note } : {}),
      ...(reference ? { referenceTable: reference } : {}),
      ...(role ? { role } : {}), ...(dependsOn ? { dependsOn } : {}),
      ...(optionsByDependencyValue ? { optionsByDependencyValue: Object.fromEntries(Object.entries(optionsByDependencyValue).map(([key, values]) => [key, values.filter((v) => typeof v === "string")])) } : {}),
      ...(optionLabels ? { optionLabels: Object.fromEntries(Object.entries(optionLabels).filter(([,value]) => typeof value === "string")) } : {}),
      ...(radioGroup ? { radioGroup } : {}) };
  });
  const outputViews = !Array.isArray(manifest.outputs) && manifest.outputs?.views
    ? manifest.outputs.views.map(({ id, label, sheet }) => ({ id, name: label, sheet }))
    : manifest.outputViews?.map(({ id, name, sheet }) => ({ id, name, sheet }));
  return { id: manifest.id, version: manifest.version, name: manifest.name,
    description: manifest.description, releaseStatus: manifest.releaseStatus,
    groups: manifest.groups.map(({ id, name, help: note }) => {
      const guide = help(modelGuide(manifest.id, manifest.version, "groups", id, note));
      return { id, name, ...(guide ? { help: guide } : {}) };
    }), fields,
    ...(manifest.inputFeedback?.length ? { inputFeedback: manifest.inputFeedback.map(({id, group, label, unit}) =>
      ({id, group, label, ...(unit === undefined ? {} : {unit})})) } : {}),
    ...(outputViews ? { outputViews } : {}),
    ...(manifest.inputRules?.ascending ? { inputRules: { ascending: manifest.inputRules.ascending.map(({label, fields}) => ({label, fields})) } } : {}) };
}
