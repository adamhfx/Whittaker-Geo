import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWorksheetInputSections,
  calculatorInputViewFromStorage,
} from "../lib/calculator-input-view";
import type { Field } from "../lib/types";

function field(id: string, label: string, group: string): Field {
  return {
    id,
    cell: id,
    label,
    unit: "",
    group,
    type: "number",
    default: null,
    required: false,
    blankOnNew: true,
  };
}

test("calculator view preference accepts the saved spreadsheet layout and safely defaults to form", () => {
  assert.equal(calculatorInputViewFromStorage("spreadsheet"), "spreadsheet");
  assert.equal(calculatorInputViewFromStorage("form"), "form");
  assert.equal(calculatorInputViewFromStorage(null), "form");
  assert.equal(calculatorInputViewFromStorage("unknown"), "form");
});

test("worksheet sections keep workbook order and show type-well presets read-only", () => {
  const fields = [
    field("fluid", "Primary reservoir fluid", "reservoir"),
    field("play", "Type-well play ID", "reservoir"),
    field("decline", "Custom annual decline", "reservoir"),
    field("associated", "Associated oil production ratio", "reservoir"),
    field("depth", "True vertical depth (TVD)", "reservoir"),
  ];
  const sections = buildWorksheetInputSections(
    "reservoir",
    fields,
    { fluid: "NG", play: "A", decline: 0.99, associated: 0.01, depth: 2500 },
    new Map([["decline", 0.25]]),
  );

  assert.deepEqual(sections.map((section) => section.title), [
    "Primary Fluid & Reservoir Parameters",
    "Production Forecast Parameters",
    "Associated Fluids",
    "Wellbore and Completion Design",
  ]);
  assert.deepEqual(sections.flatMap((section) => section.rows.map((row) => row.rowNumber)), [1, 2, 3, 4, 5]);
  assert.equal(sections[1].rows[1].value, 0.25);
  assert.equal(sections[1].rows[1].readOnly, true);
  assert.equal(sections[1].rows[1].field.id, "decline");
  assert.equal(sections[2].rows[0].value, 0.01);
  assert.equal(sections[2].rows[0].readOnly, false);
});

test("workbook cost and fiscal field labels map into their named vertical sections", () => {
  const costs = buildWorksheetInputSections("costs", [
    field("vertical", "Vertical drilling unit cost at 1,500 m TVD", "costs"),
    field("lateral", "Lateral drilling unit cost at 1,000 m", "costs"),
    field("testing", "Perforating and testing cost", "costs"),
  ], {});
  assert.deepEqual(costs.map((section) => section.title), [
    "Vertical drilling",
    "Lateral drilling",
    "Other cost assumptions",
  ]);

  const fiscal = buildWorksheetInputSections("fiscal", [
    field("capex", "Total capex multiplier", "fiscal"),
    field("regime", "Fiscal model selector", "fiscal"),
    field("tax", "Selected CIT rate", "fiscal"),
  ], {});
  assert.deepEqual(fiscal.map((section) => section.title), [
    "Scenario Builder Sensitivity Multipliers",
    "Fiscal Model Terms",
    "Regional CIT Rates",
  ]);
});
