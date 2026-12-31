import assert from "node:assert/strict";
import test from "node:test";
import { parseLiveResult } from "../lib/evaluation";
import { isLiveCalculationResult } from "../lib/live-calculation";
import { chartViewBoxWidth, outputSummarySections } from "../lib/output-presentation";
import type { LiveSummaryItem, Manifest } from "../lib/types";

const manifest = {
  id: "state-rent",
  version: "2.0.0-candidate.1",
  name: "State Rent",
  description: "Fixture",
  groups: [],
  fields: [],
  outputs: { views: [{ id: "executive-dashboard", label: "Dashboard", sheet: "Dashboard OUTPUT", sourceRange: "C4:AH44" }] },
  multipliers: [],
  runtimeSha256: "private",
  releaseStatus: "review_required",
} as unknown as Manifest;

function result(overrides: Record<string, unknown> = {}) {
  return {
    calculatorId: manifest.id,
    calculatorVersion: manifest.version,
    durationSeconds: 0.4,
    outputSheets: [{ name: "Dashboard OUTPUT", rows: [] }],
    summary: [
      { section: "Investor", label: "IRR: Ratio", value: 0.184, unit: "Ratio", format: "0.000" },
    ],
    charts: [
      {
        title: "Production (MM boe)",
        kind: "column",
        categories: [1, 2, 3],
        series: [{ name: "Oil / Liquids", values: [1.2, null, 2.5] }],
      },
    ],
    ...overrides,
  };
}

test("evaluation schema accepts bounded presentation values and strips source references", () => {
  const parsed = parseLiveResult(
    result({
      summary: [{ ...result().summary[0], sourceCell: "D35", formula: "SECRET" }],
      charts: [{
        ...result().charts[0],
        sourceRange: "MODEL!AI7:AI36",
        series: [{ name: "Gas", values: [1, 2, 3], sourceRange: "MODEL!AI7:AI36" }],
      }],
    }),
    manifest,
  );

  assert.equal(parsed.summary?.[0].label, "IRR: Ratio");
  assert.deepEqual(parsed.charts?.[0].categories, [1, 2, 3]);
  assert.equal(JSON.stringify(parsed).includes("SECRET"), false);
  assert.equal(JSON.stringify(parsed).includes("sourceRange"), false);
  assert.equal(JSON.stringify(parsed).includes("sourceCell"), false);
});

test("evaluation schema rejects non-finite and oversized presentation data", () => {
  assert.throws(() => parseLiveResult(result({
    summary: [{ label: "Bad", value: Number.POSITIVE_INFINITY }],
  }), manifest));
  assert.throws(() => parseLiveResult(result({
    charts: [{ ...result().charts[0], series: [{ name: "Bad", values: [1, Number.NaN, 3] }] }],
  }), manifest));
  assert.throws(() => parseLiveResult(result({
    charts: [{ ...result().charts[0], series: [{ name: "Short", values: [1, 2] }] }],
  }), manifest));
  assert.throws(() => parseLiveResult(result({
    charts: [{ ...result().charts[0], categories: Array.from({ length: 101 }, (_, index) => index), series: [{ name: "Long", values: Array(101).fill(1) }] }],
  }), manifest));
});

test("browser live-result parser accepts presentation data but rejects unsafe chart points", () => {
  const valid = result();
  assert.equal(isLiveCalculationResult(valid), true);
  assert.equal(isLiveCalculationResult({
    ...valid,
    charts: [{ ...valid.charts[0], series: [{ name: "Bad", values: [1, Number.POSITIVE_INFINITY, 3] }] }],
  }), false);
  assert.equal(isLiveCalculationResult({
    ...valid,
    summary: Array.from({ length: 31 }, (_, index) => ({ label: `KPI ${index}`, value: index })),
  }), false);
});

test("dashboard sections and Investor metrics use the requested order without changing source items", () => {
  const legacy: LiveSummaryItem = { label: "Legacy outcome", value: "carry-through", unit: "items", format: "@" };
  const otherInvestor: LiveSummaryItem = { section: "Investor", label: "Investor margin", value: 0.42, unit: "Ratio", format: "0.00" };
  const capital: LiveSummaryItem = { section: "Investor", label: "Total capital investment", value: 1200000, unit: "USD", format: "#,##0" };
  const irr: LiveSummaryItem = { section: "Investor", label: "IRR: Ratio", value: 0.961, unit: "Ratio", format: "0.000" };
  const npv: LiveSummaryItem = { section: "Investor", label: "NPV at selected discount rate", value: 250000, unit: "USD", format: "$#,##0.00" };
  const sourceOrder: LiveSummaryItem[] = [
    { section: "Project Overview", label: "Overview", value: 1 },
    legacy,
    otherInvestor,
    { section: "Government", label: "Government outcome", value: 2 },
    capital,
    { section: "Additional investor outcomes", label: "Additional outcome", value: 3 },
    irr,
    { section: "Other section", label: "Other result", value: 4 },
    npv,
  ];

  const sections = outputSummarySections(sourceOrder);

  assert.deepEqual(sections.map(({ name }) => name), [
    "Investor",
    "Government",
    "Additional investor outcomes",
    "Project Overview",
    "Summary",
    "Other section",
  ]);
  assert.deepEqual(sections[0].items, [npv, irr, capital, otherInvestor]);
  assert.equal(sections[0].items[0], npv);
  assert.deepEqual(sections[0].items[0], {
    section: "Investor",
    label: "NPV at selected discount rate",
    value: 250000,
    unit: "USD",
    format: "$#,##0.00",
  });
  assert.deepEqual(sourceOrder.map(({ label }) => label), [
    "Overview", "Legacy outcome", "Investor margin", "Government outcome", "Total capital investment",
    "Additional outcome", "IRR: Ratio", "Other result", "NPV at selected discount rate",
  ]);
  assert.deepEqual(sections[4].items, [legacy]);
});

test("unknown and legacy dashboard sections keep their first-seen order", () => {
  const sections = outputSummarySections([
    { section: "Legacy B", label: "B1", value: 1 },
    { label: "Unsectioned 1", value: 2 },
    { section: "Legacy A", label: "A1", value: 3 },
    { label: "Unsectioned 2", value: 4 },
    { section: "Legacy B", label: "B2", value: 5 },
  ]);

  assert.deepEqual(sections.map(({ name }) => name), ["Legacy B", "Summary", "Legacy A"]);
  assert.deepEqual(sections.map(({ items }) => items.map(({ label }) => label)), [
    ["B1", "B2"],
    ["Unsectioned 1", "Unsectioned 2"],
    ["A1"],
  ]);
});

test("chart viewBox width stays readable while following narrow and wide cards", () => {
  assert.equal(chartViewBoxWidth(0), 720);
  assert.equal(chartViewBoxWidth(Number.NaN), 720);
  assert.equal(chartViewBoxWidth(280), 320);
  assert.equal(chartViewBoxWidth(417.4), 417);
  assert.equal(chartViewBoxWidth(920), 720);
});
