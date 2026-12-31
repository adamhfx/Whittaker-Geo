import assert from "node:assert/strict";
import test from "node:test";
import { buildWorksheetInputSections } from "../lib/calculator-input-view";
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

test("worksheet sections keep workbook order and show editable type-well presets", () => {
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
  assert.equal(sections[1].rows[1].readOnly, false);
  assert.equal(sections[1].rows[1].field.id, "decline");
  assert.equal(sections[2].rows[0].value, 0.01);
  assert.equal(sections[2].rows[0].readOnly, false);
});

test("workbook cost and fiscal fields map into their named sections", () => {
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
    field("opex", "Total opex multiplier", "fiscal"),
    field("oil-prod", "Oil production multiplier", "fiscal"),
    field("gas-prod", "Gas production multiplier", "fiscal"),
    field("water-prod", "Water production multiplier", "fiscal"),
    field("oil-price", "Oil / condensate price multiplier", "fiscal"),
    field("region", "Fiscal region", "fiscal"),
    field("gas-price", "Gas price multiplier", "fiscal"),
    field("regime", "Fiscal model selector", "fiscal"),
    field("discount", "Discount rate", "fiscal"),
    field("na-tax", "North America corporate income tax rate", "fiscal"),
    field("nafrica-tax", "North Africa corporate income tax rate", "fiscal"),
    field("europe-tax", "Europe corporate income tax rate", "fiscal"),
    field("central-asia-tax", "Central Asia corporate income tax rate", "fiscal"),
    field("ssa-tax", "Sub-Saharan Africa corporate income tax rate", "fiscal"),
    field("middle-east-tax", "Middle East corporate income tax rate", "fiscal"),
    field("sea-tax", "Southeast Asia corporate income tax rate", "fiscal"),
  ], {});
  assert.deepEqual(fiscal.map((section) => section.title), [
    "Scenario Builder Sensitivity Multipliers",
    "Fiscal Model Terms",
    "Regional CIT Rates",
  ]);
  assert.deepEqual(fiscal.map((section) => section.rows.map((row) => row.field.id)), [
    ["capex", "opex", "oil-prod", "gas-prod", "water-prod", "oil-price", "gas-price"],
    ["region", "regime", "discount"],
    ["na-tax", "nafrica-tax", "europe-tax", "central-asia-tax", "ssa-tax", "middle-east-tax", "sea-tax"],
  ]);
  assert.deepEqual(fiscal.flatMap((section) => section.rows.map((row) => row.rowNumber)), Array.from({ length: 17 }, (_, index) => index + 1));
});
