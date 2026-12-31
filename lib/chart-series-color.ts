const SERIES_COLORS = ["#002d43", "#596238", "#49778b", "#b28b4c", "#758b63", "#8e6262"];

export const GAS_COLOR = "#b83232";
export const OIL_COLOR = "#267348";

/** Product identity, rather than series order, controls the production colors. */
export function chartSeriesColor(name: string, index: number): string {
  const gas = /\b(?:gas|NG)\b/i.test(name);
  const oil = /\b(?:oil|liquids?|condensate)\b/i.test(name);
  if (gas && !oil) return GAS_COLOR;
  if (oil && !gas) return OIL_COLOR;
  return SERIES_COLORS[((index % SERIES_COLORS.length) + SERIES_COLORS.length) % SERIES_COLORS.length];
}
