import type { Field } from "./types";

type NumberField = Pick<Field, "type" | "group" | "label">;

const groupedDisplay = new Intl.NumberFormat("en-CA", {
  useGrouping: true,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// Presentation rules from the client workbook's input formats. Keep labels and
// groups here so neither private source coordinates nor formulas reach the UI.
export function usesGroupedInputFormat(field: NumberField): boolean {
  if (field.type !== "number") return false;
  if (field.group === "reservoir") return true;
  if (field.group === "facilities") return /\bdesign capacity\b/i.test(field.label);
  return field.group === "costs" &&
    /^(?:perforating and testing cost|stimulation \(HF\) cost)$/i.test(field.label.trim());
}

/** null is blank; undefined is invalid or an unfinished edit. */
export function parseInputNumber(raw: string): number | null | undefined {
  const text = raw.trim();
  if (!text) return null;
  const plain = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  const grouped = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?(?:e[+-]?\d+)?$/i;
  if (!plain.test(text) && !grouped.test(text)) return undefined;
  const value = Number(text.replace(/,/g, ""));
  return Number.isFinite(value) ? value : undefined;
}

export function formatInputNumber(field: NumberField, value: string | number | null | undefined): string {
  if (value == null || value === "") return "";
  const parsed = typeof value === "number" ? value : parseInputNumber(value);
  if (parsed == null || !Number.isFinite(parsed) || !usesGroupedInputFormat(field)) return String(value);
  return groupedDisplay.format(parsed);
}

/** Make tiny ratios legible when the requested two-place display rounds to zero. */
export function inputPrecisionHint(field: NumberField, value: string | number | null | undefined): string | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? parseInputNumber(value) : null;
  if (!usesGroupedInputFormat(field) || parsed == null || parsed === 0 || !Number.isFinite(parsed)) return undefined;
  if (Math.abs(parsed) < 0.005) return `Full value: ${parsed}`;
  return undefined;
}
