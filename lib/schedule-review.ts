import { parseInputNumber } from "./input-number-format";
import { validateInputs } from "./validation";
import type { Field, InputValues, Manifest } from "./types";

export type ScheduleReviewActivity = {
  key: string;
  scheduleRow: number;
  label: string;
  unit: string;
};

export type ScheduleReviewCell = {
  activityKey: string;
  field: Field | null;
  value: string | number | null;
  raw?: string;
  issues: string[];
};

export type ScheduleReviewYear = {
  year: number;
  cells: ScheduleReviewCell[];
  issues: string[];
};

export type ScheduleReviewOverview = {
  activities: ScheduleReviewActivity[];
  years: ScheduleReviewYear[];
  milestoneIssue: string | null;
  issueCount: number;
};

type ActivityIdentity = {
  key: string;
  scheduleRow: number;
  label: string;
  unit: string;
  sortLabel: string;
  sortUnit: string;
};

const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

function semanticLabel(label: string) {
  return label
    .trim()
    .replace(/^year\s*\d+\s*[:\-–—]?\s*/i, "")
    .replace(/[\s·—–-]*\byear\s+\d+\s*$/i, "")
    .replace(/\s+/g, " ");
}

function identityFor(field: Field): ActivityIdentity {
  const scheduleRow = Number.isFinite(field.scheduleRow) ? field.scheduleRow! : 0;
  const label = semanticLabel(field.label);
  const unit = field.unit.trim();
  const sortLabel = label.toLocaleLowerCase();
  const sortUnit = unit.toLocaleLowerCase();
  return {
    key: JSON.stringify([scheduleRow, sortLabel, sortUnit]),
    scheduleRow,
    label,
    unit,
    sortLabel,
    sortUnit,
  };
}

function oneFieldManifest(field: Field): Manifest {
  return {
    id: "schedule-review",
    version: "review",
    name: "Schedule review",
    description: "",
    groups: [],
    fields: [field],
    releaseStatus: "review",
    outputs: [],
    multipliers: [],
    runtimeSha256: "",
  };
}

function resolveCellValue(
  field: Field,
  inputs: InputValues,
  numericDrafts: Record<string, string>,
): { value: string | number | null; raw?: string; validationValue: string | number | null | undefined } {
  if (field.type !== "number") {
    const value = owns(inputs, field.id) ? inputs[field.id] : null;
    return { value, validationValue: value };
  }

  const hasDraft = owns(numericDrafts, field.id);
  const source = hasDraft ? numericDrafts[field.id] : inputs[field.id];
  if (source === null || source === undefined || (typeof source === "string" && source.trim() === "")) {
    return {
      value: 0,
      raw: typeof source === "string" ? source : undefined,
      validationValue: source,
    };
  }
  if (typeof source === "number") {
    if (!Number.isFinite(source)) {
      const raw = String(source);
      return { value: raw, raw, validationValue: source };
    }
    return { value: source, validationValue: source };
  }
  if (!hasDraft) return { value: source, raw: source, validationValue: source };

  const parsed = parseInputNumber(source);
  if (parsed === undefined) return { value: source, raw: source, validationValue: source };
  if (parsed === null) return { value: 0, raw: source, validationValue: source };
  return { value: parsed, raw: source, validationValue: parsed };
}

function fieldIssues(field: Field, validationValue: string | number | null | undefined): string[] {
  // Validate one field at a time so required/range/integer/choice checks share
  // the application validator without repeating its global milestone rule.
  const manifest = oneFieldManifest(field);
  const values: InputValues = {};
  if (validationValue !== undefined) values[field.id] = validationValue;
  return validateInputs(values, manifest, true)
    .filter((issue) => issue !== "Choose exactly one facilities completion year.");
}

function compareText(left: string, right: string) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function buildScheduleReview(
  fields: Field[],
  inputs: InputValues,
  numericDrafts: Record<string, string>,
): ScheduleReviewOverview {
  const scheduleFields = fields.filter(
    (field) => field.group === "schedule" && Number.isFinite(field.year),
  );
  const identities = new Map<string, ActivityIdentity>();
  const fieldsByYearAndActivity = new Map<number, Map<string, Field[]>>();
  for (const field of scheduleFields) {
    const identity = identityFor(field);
    if (!identities.has(identity.key)) identities.set(identity.key, identity);
    const byActivity = fieldsByYearAndActivity.get(field.year!) ?? new Map<string, Field[]>();
    const matches = byActivity.get(identity.key) ?? [];
    matches.push(field);
    byActivity.set(identity.key, matches);
    fieldsByYearAndActivity.set(field.year!, byActivity);
  }

  const activities = Array.from(identities.values())
    .sort((a, b) => a.scheduleRow - b.scheduleRow || compareText(a.sortLabel, b.sortLabel) || compareText(a.sortUnit, b.sortUnit))
    .map(({ key, scheduleRow, label, unit }) => ({ key, scheduleRow, label, unit }));

  const years = Array.from(fieldsByYearAndActivity.keys()).sort((a, b) => a - b);
  const selectedMilestones = scheduleFields.filter(
    (field) => field.type === "milestone" && inputs[field.id] === "X",
  );
  const hasMilestoneFields = scheduleFields.some((field) => field.type === "milestone");
  const milestoneIssue = !hasMilestoneFields
    ? null
    : selectedMilestones.length === 0
      ? "Choose a facilities completion year."
      : selectedMilestones.length > 1
        ? "Choose only one facilities completion year."
        : null;
  const duplicateMilestoneIds = new Set(
    selectedMilestones.length > 1 ? selectedMilestones.map((field) => field.id) : [],
  );

  const reviewedYears: ScheduleReviewYear[] = years.map((year) => {
    const byActivity = fieldsByYearAndActivity.get(year)!;
    const cells = activities.map((activity): ScheduleReviewCell => {
      const matching = [...(byActivity.get(activity.key) ?? [])].sort((a, b) => compareText(a.id, b.id));
      const field = matching[0] ?? null;
      if (!field) return { activityKey: activity.key, field: null, value: null, issues: [] };

      const resolved = resolveCellValue(field, inputs, numericDrafts);
      const issues = fieldIssues(field, resolved.validationValue);
      if (matching.length > 1) issues.push("Multiple fields map to this activity and year.");
      if (duplicateMilestoneIds.has(field.id)) issues.push("Facilities completion is marked more than once.");
      return { activityKey: activity.key, field, value: resolved.value, raw: resolved.raw, issues };
    });
    return {
      year,
      cells,
      issues: Array.from(new Set(cells.flatMap((cell) => cell.issues))),
    };
  });

  const cellIssueCount = reviewedYears.reduce(
    (sum, year) => sum + year.cells.reduce((count, cell) => count + cell.issues.length, 0),
    0,
  );
  return {
    activities,
    years: reviewedYears,
    milestoneIssue,
    issueCount: cellIssueCount + (milestoneIssue ? 1 : 0),
  };
}
