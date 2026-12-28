import assert from "node:assert/strict";
import test from "node:test";
import { formatInputNumber, inputPrecisionHint, parseInputNumber, usesGroupedInputFormat } from "../lib/input-number-format";

const volume = { type: "number", group: "reservoir", label: "Petroleum initially in place (PIIP)" };
test("workbook grouped inputs display commas and two decimals without changing numeric precision", () => {
  assert.equal(formatInputNumber(volume, 6250000), "6,250,000.00");
  assert.equal(formatInputNumber(volume, 1234.56789), "1,234.57");
  assert.equal(formatInputNumber(volume, -1234.5), "-1,234.50");
  assert.equal(formatInputNumber(volume, 0), "0.00");
  assert.equal(formatInputNumber(volume, null), "");
  assert.equal(formatInputNumber(volume, "1e-"), "1e-");
  assert.equal(parseInputNumber("1,234.56789"), 1234.56789);
});
test("comma parsing accepts valid pasted numbers and retains unfinished or invalid edits", () => {
  for (const value of ["1,23", "1,,234", "12,345,67", "1,234.5,6", "1,", "--2", "Infinity", "1e309", "1e-"]) {
    assert.equal(parseInputNumber(value), undefined, value);
  }
  assert.equal(parseInputNumber(" 1,234,567.80 "), 1234567.8);
  assert.equal(parseInputNumber("-1,234.5"), -1234.5);
  assert.equal(parseInputNumber("1,234e-2"), 12.34);
  assert.equal(parseInputNumber(".00004"), 0.00004);
  assert.equal(parseInputNumber("  "), null);
});
test("only workbook comma-formatted fields receive grouped presentation", () => {
  assert.equal(usesGroupedInputFormat({ type: "number", group: "facilities", label: "Gas facilities tier 1 — Design capacity" }), true);
  assert.equal(usesGroupedInputFormat({ type: "number", group: "costs", label: "Stimulation (HF) cost" }), true);
  for (const field of [
    { type: "number", group: "schedule", label: "Producer wells drilled" },
    { type: "number", group: "costs", label: "Vertical drilling unit cost at 1,500 m TVD" },
    { type: "number", group: "fiscal", label: "Discount rate" },
    { type: "select", group: "reservoir", label: "Type-well play ID" },
  ]) assert.equal(usesGroupedInputFormat(field), false, field.label);
});
test("small ratios keep a visible full-value hint and their exact input value", () => {
  assert.equal(formatInputNumber(volume, 0.00004), "0.00");
  assert.equal(inputPrecisionHint(volume, 0.00004), "Full value: 0.00004");
  assert.equal(inputPrecisionHint(volume, 0), undefined);
  assert.equal(inputPrecisionHint(volume, 0.75), undefined);
  assert.equal(parseInputNumber("0.00004"), 0.00004);
});
