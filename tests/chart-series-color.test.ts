import assert from "node:assert/strict";
import test from "node:test";
import { chartSeriesColor, GAS_COLOR, OIL_COLOR } from "../lib/chart-series-color";

test("Gas and Oil retain the requested identity colors after series reorder or filtering", () => {
  for (let position = 0; position < 8; position++) {
    for (const name of ["Gas", "Annual gas production", "Natural Gas (MMboe)", "NG"]) assert.equal(chartSeriesColor(name, position), GAS_COLOR);
    for (const name of ["Oil", "Oil / Liquids", "Annual oil production", "Condensate"]) assert.equal(chartSeriesColor(name, position), OIL_COLOR);
  }
  assert.notEqual(chartSeriesColor("Contractor", 0), GAS_COLOR);
  assert.notEqual(chartSeriesColor("Soil", 0), OIL_COLOR);
});
