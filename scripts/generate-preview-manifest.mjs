import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const manifestArgument = process.argv.indexOf("--manifest");
const sourcePath = manifestArgument >= 0
  ? path.resolve(process.argv[manifestArgument + 1] || "")
  : path.join(root, "models", "state-rent", "2.3.0-candidate.1.json");
const outputArgument = process.argv.indexOf("--output");
const outputPath = outputArgument >= 0
  ? path.resolve(process.argv[outputArgument + 1] || "")
  : path.join(root, "app", "preview", "manifest.ts");
const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
const approvalArgument = process.argv.indexOf("--approval-record");
let previewApproval = { approved: false };
if (approvalArgument >= 0) {
  const approval = JSON.parse(fs.readFileSync(path.resolve(process.argv[approvalArgument + 1] || ""), "utf8"));
  if (approval.calculator !== source.id || approval.activeVersion !== source.version ||
      !/^[a-f0-9]{64}$/.test(source.runtimeSha256 ?? "") ||
      approval.runtimeSha256 !== source.runtimeSha256 ||
      typeof approval.approvedAt !== "string" || !Number.isFinite(Date.parse(approval.approvedAt)) ||
      typeof approval.approvedBy !== "string" || !approval.approvedBy.trim()) {
    throw new Error("The approval record does not match this model's immutable identity.");
  }
  previewApproval = { approved: true, approvedAt: approval.approvedAt };
}
const referenceOverrides = JSON.parse(fs.readFileSync(path.join(root, "lib", "model-reference-overrides.json"), "utf8"));

// Keep this allowlist deliberately narrow. In particular, never expose repairs,
// runtime/source hashes, paths, formulas, or review metadata to the browser.
const fieldKeys = [
  "id",
  "label",
  "unit",
  "group",
  "type",
  "default",
  "required",
  "blankOnNew",
  "options",
  "year",
  "scheduleRow",
  "min",
  "max",
  "exclusiveMin",
  "exclusiveMax",
  "integer",
  "role",
  "dependsOn",
  "optionsByDependencyValue",
  "optionLabels",
  "radioGroup",
];
const guide = JSON.parse(fs.readFileSync(path.join(root, "lib", "model-guide.json"), "utf8"));
function note(kind, key, fallback) {
  if (source.id === guide.calculatorId && source.version === guide.version && Object.hasOwn(guide[kind], key))
    return guide[kind][key];
  return fallback;
}
function referenceTable(field) {
  const fieldAddress = field.id.slice(field.id.lastIndexOf(":") + 1);
  const referenceId = referenceOverrides.calculatorId === source.id
    ? referenceOverrides.versions?.[source.version]?.[fieldAddress]
    : undefined;
  return safeReferenceTable(referenceId ? referenceOverrides.tables[referenceId] : field.referenceTable);
}
function safeReferenceTable(value) {
  if (!value || typeof value.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value.id)
    || typeof value.title !== "string" || value.title.length > 120
    || (value.description !== undefined && (typeof value.description !== "string" || value.description.length > 300))
    || !Array.isArray(value.columns) || value.columns.length === 0 || value.columns.length > 12
    || !Array.isArray(value.rows) || value.rows.length === 0 || value.rows.length > 20) return undefined;

  const columns = [];
  for (const column of value.columns) {
    if (!column || typeof column.key !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(column.key)
      || typeof column.label !== "string" || column.label.length > 80) return undefined;
    columns.push({ key: column.key, label: column.label });
  }

  const rows = [];
  for (const candidate of value.rows) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return undefined;
    const row = {};
    for (const column of columns) {
      if (typeof candidate[column.key] !== "string" || candidate[column.key].length > 500) return undefined;
      row[column.key] = candidate[column.key];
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
const fields = source.fields.map((field) => {
  const publicField = Object.fromEntries(
    fieldKeys
      .filter((key) => Object.hasOwn(field, key))
      .map((key) => [key, field[key]]),
  );
  const helpNote = note("fields", field.id, field.help);
  const fieldReference = referenceTable(field);
  return {
    ...publicField,
    ...(fieldReference ? { referenceTable: fieldReference } : {}),
    ...(helpNote ? { help: { title: helpNote.title, body: helpNote.body } } : {}),
  };
});
const manifest = {
  id: source.id,
  version: source.version,
  name: source.name,
  description: source.description,
  releaseStatus: previewApproval.approved ? "approved" : source.releaseStatus,
  groups: source.groups.map(({ id, name, help }) => ({ id, name,
    ...(note("groups", id, help) ? { help: note("groups", id, help) } : {}) })),
  ...(source.inputRules?.ascending ? { inputRules: { ascending: source.inputRules.ascending.map(({label, fields}) => ({label, fields})) } } : {}),
  ...(!Array.isArray(source.outputs) && source.outputs?.views ? { outputViews:
    source.outputs.views.map(({id,label,sheet}) => ({id,name:label,sheet})) } : {}),
  fields,
  ...(source.inputFeedback?.length ? {inputFeedback: source.inputFeedback.map(({id,group,label,unit}) =>
    ({id,group,label,...(unit === undefined ? {} : {unit})}))} : {}),
};

const contents = `// Generated by scripts/generate-preview-manifest.mjs. Do not edit by hand.\nexport const previewManifest = ${JSON.stringify(manifest, null, 2)} as const;\nexport const previewApproval = ${JSON.stringify(previewApproval, null, 2)} as const;\n`;
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, contents);
console.log(
  `Wrote ${fields.length} sanitized fields to ${path.relative(root, outputPath)}`,
);
