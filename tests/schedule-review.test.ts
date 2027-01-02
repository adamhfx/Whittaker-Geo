import assert from "node:assert/strict";
import test from "node:test";
import { previewManifest } from "../app/preview/manifest";
import { buildScheduleReview } from "../lib/schedule-review";
import type { Field, InputValues, Manifest } from "../lib/types";

const manifest = previewManifest as unknown as Manifest;
const scheduleFields = manifest.fields.filter((field) => field.group === "schedule");

function cellFor(
  review: ReturnType<typeof buildScheduleReview>,
  year: number,
  activity: (label: string) => boolean,
) {
  const target = review.activities.find((item) => activity(item.label));
  assert.ok(target, "expected schedule activity");
  const row = review.years.find((item) => item.year === year);
  assert.ok(row, `expected year ${year}`);
  const cell = row.cells.find((item) => item.activityKey === target.key);
  assert.ok(cell, `expected activity in year ${year}`);
  return cell;
}

function inputsFor(fields: Field[]): InputValues {
  return Object.fromEntries(fields.map((field) => [field.id, field.default]));
}

test("sorts real 2.3 schedule years and groups all 86 fields by semantic activity", () => {
  const review = buildScheduleReview(scheduleFields, inputsFor(scheduleFields), {});
  assert.deepEqual(review.years.map((row) => row.year), Array.from({ length: 20 }, (_, index) => index + 1));
  assert.equal(review.activities.length, 6);
  assert.equal(review.years.flatMap((row) => row.cells).filter((cell) => cell.field).length, 86);
  assert.equal(review.activities.some((activity) => /seismic acquisition/i.test(activity.label)), true);
  assert.equal(review.years[19].year, 20);
});

test("keeps a present blank numeric cell distinct from a missing activity cell", () => {
  const acquisition = scheduleFields.find(
    (field) => field.year === 1 && /seismic acquisition/i.test(field.label),
  );
  assert.ok(acquisition);
  const inputs = inputsFor(scheduleFields);
  inputs[acquisition.id] = "";
  const review = buildScheduleReview(scheduleFields, inputs, {});
  const present = cellFor(review, 1, (label) => /seismic acquisition/i.test(label));
  const absent = cellFor(review, 4, (label) => /seismic acquisition/i.test(label));
  assert.equal(present.field?.id, acquisition.id);
  assert.equal(present.value, 0);
  assert.equal(absent.field, null);
  assert.equal(absent.value, null);
});

test("preserves a late-year numeric draft exactly and applies no outlier heuristic", () => {
  const producer = scheduleFields.find(
    (field) => field.year === 13 && /producer wells/i.test(field.label),
  );
  assert.ok(producer);
  const review = buildScheduleReview(scheduleFields, inputsFor(scheduleFields), { [producer.id]: "12,345" });
  const cell = cellFor(review, 13, (label) => /producer wells/i.test(label));
  assert.equal(cell.raw, "12,345");
  assert.equal(cell.value, 12345);
  assert.deepEqual(cell.issues, []);
});

test("preserves high precision small drafts and leaves large valid counts to the workbook rules", () => {
  const seismic = scheduleFields.find(
    (field) => field.year === 1 && /seismic acquisition/i.test(field.label),
  );
  const producer = scheduleFields.find(
    (field) => field.year === 20 && /producer wells/i.test(field.label),
  );
  assert.ok(seismic);
  assert.ok(producer);
  const review = buildScheduleReview(scheduleFields, inputsFor(scheduleFields), {
    [seismic.id]: "0.000000000001234567",
    [producer.id]: "999999999",
  });
  const small = cellFor(review, 1, (label) => /seismic acquisition/i.test(label));
  const large = cellFor(review, 20, (label) => /producer wells/i.test(label));
  assert.equal(small.raw, "0.000000000001234567");
  assert.equal(small.value, Number("0.000000000001234567"));
  assert.deepEqual(small.issues, []);
  assert.equal(large.raw, "999999999");
  assert.equal(large.value, 999999999);
  assert.deepEqual(large.issues, []);
});

test("uses current numeric validation for range, integer, invalid and nonfinite drafts", () => {
  const exploration = scheduleFields.find(
    (field) => field.year === 1 && /exploration wells/i.test(field.label),
  );
  assert.ok(exploration);

  const negative = cellFor(
    buildScheduleReview(scheduleFields, inputsFor(scheduleFields), { [exploration.id]: "-2" }),
    1,
    (label) => /exploration wells/i.test(label),
  );
  assert.equal(negative.value, -2);
  assert.match(negative.issues.join(" "), /outside its allowed range/i);

  const fractional = cellFor(
    buildScheduleReview(scheduleFields, inputsFor(scheduleFields), { [exploration.id]: "1.5" }),
    1,
    (label) => /exploration wells/i.test(label),
  );
  assert.equal(fractional.value, 1.5);
  assert.match(fractional.issues.join(" "), /whole number/i);

  const nonfinite = cellFor(
    buildScheduleReview(scheduleFields, inputsFor(scheduleFields), { [exploration.id]: "  1e309  " }),
    1,
    (label) => /exploration wells/i.test(label),
  );
  assert.equal(nonfinite.raw, "  1e309  ");
  assert.equal(nonfinite.value, "  1e309  ");
  assert.match(nonfinite.issues.join(" "), /must be a number/i);

  const unfinished = cellFor(
    buildScheduleReview(scheduleFields, inputsFor(scheduleFields), { [exploration.id]: "2e+" }),
    1,
    (label) => /exploration wells/i.test(label),
  );
  assert.equal(unfinished.raw, "2e+");
  assert.equal(unfinished.value, "2e+");
  assert.match(unfinished.issues.join(" "), /must be a number/i);
});

test("shows required blank values as zero while retaining required and choice validation", () => {
  const required: Field = {
    id: "required-number", cell: "A1", label: "Required count", unit: "wells",
    group: "schedule", type: "number", default: null, required: true, blankOnNew: true,
    year: 1, scheduleRow: 1, min: 0, integer: true,
  };
  const requiredCell = cellFor(
    buildScheduleReview([required], { [required.id]: null }, {}),
    1,
    () => true,
  );
  assert.equal(requiredCell.value, 0);
  assert.match(requiredCell.issues.join(" "), /is required/i);

  const choice: Field = {
    id: "choice", cell: "A2", label: "Schedule choice", unit: "",
    group: "schedule", type: "select", default: "A", required: true, blankOnNew: false,
    year: 1, scheduleRow: 2, options: ["A", "B"],
  };
  const choiceCell = cellFor(
    buildScheduleReview([choice], { [choice.id]: "C" }, {}),
    1,
    () => true,
  );
  assert.match(choiceCell.issues.join(" "), /invalid selection/i);
});

test("validates pending numeric drafts as numbers but rejects stored numeric strings", () => {
  const exploration = scheduleFields.find(
    (field) => field.year === 1 && /exploration wells/i.test(field.label),
  );
  assert.ok(exploration);
  const storedString = cellFor(
    buildScheduleReview(scheduleFields, { ...inputsFor(scheduleFields), [exploration.id]: "10" }, {}),
    1,
    (label) => /exploration wells/i.test(label),
  );
  assert.equal(storedString.value, "10");
  assert.match(storedString.issues.join(" "), /must be a number/i);

  const pendingDraft = cellFor(
    buildScheduleReview(scheduleFields, { ...inputsFor(scheduleFields), [exploration.id]: 2 }, { [exploration.id]: "10" }),
    1,
    (label) => /exploration wells/i.test(label),
  );
  assert.equal(pendingDraft.value, 10);
  assert.equal(pendingDraft.raw, "10");
  assert.deepEqual(pendingDraft.issues, []);
});

test("summarizes a missing milestone without marking every year invalid", () => {
  const inputs = inputsFor(scheduleFields);
  for (const field of scheduleFields.filter((item) => item.type === "milestone")) inputs[field.id] = "";
  const review = buildScheduleReview(scheduleFields, inputs, {});
  assert.match(review.milestoneIssue ?? "", /choose a facilities completion year/i);
  assert.ok(review.years.every((row) => row.cells.filter((cell) => cell.field?.type === "milestone").every((cell) => cell.issues.length === 0)));
});

test("marks only duplicate selected milestone years", () => {
  const inputs = inputsFor(scheduleFields);
  for (const field of scheduleFields.filter((item) => item.type === "milestone")) inputs[field.id] = "";
  for (const year of [5, 13]) {
    const field = scheduleFields.find((item) => item.type === "milestone" && item.year === year);
    assert.ok(field);
    inputs[field.id] = "X";
  }
  const review = buildScheduleReview(scheduleFields, inputs, {});
  assert.match(review.milestoneIssue ?? "", /only one/i);
  for (const year of review.years) {
    const cell = year.cells.find((item) => item.field?.type === "milestone");
    assert.ok(cell);
    assert.equal(cell.issues.some((issue) => /marked more than once/i.test(issue)), year.year === 5 || year.year === 13);
  }
});

test("supports older schedule fields without scheduleRow using stable label and unit identity", () => {
  const first: Field = {
    id: "legacy-one", cell: "B2", label: "Year 1 Exploration Wells", unit: "Wells/Year",
    group: "schedule", type: "number", default: 0, required: false, blankOnNew: true, year: 1, min: 0, integer: true,
  };
  const second: Field = {
    id: "legacy-two", cell: "B3", label: "Exploration Wells — Year 2", unit: "wells/year",
    group: "schedule", type: "number", default: 0, required: false, blankOnNew: true, year: 2, min: 0, integer: true,
  };
  const review = buildScheduleReview([second, first], { [first.id]: 2, [second.id]: 3 }, {});
  assert.equal(review.activities.length, 1);
  assert.equal(review.activities[0].scheduleRow, 0);
  assert.deepEqual(review.years.map((row) => row.year), [1, 2]);
  assert.equal(review.years[0].cells[0].value, 2);
  assert.equal(review.years[1].cells[0].value, 3);
});
