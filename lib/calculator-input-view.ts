import type { Field, InputValues } from "./types";

export type CalculatorInputView = "form" | "spreadsheet";

export const CALCULATOR_INPUT_VIEW_STORAGE_KEY = "whittaker-geo:calculator-input-view";

export type WorksheetInputRow = {
  rowNumber: number;
  field: Field;
  value: InputValues[string];
  readOnly: boolean;
};

export type WorksheetInputSection = {
  id: string;
  title: string;
  rows: WorksheetInputRow[];
};

export function calculatorInputViewFromStorage(value: string | null): CalculatorInputView {
  return value === "spreadsheet" ? "spreadsheet" : "form";
}

export function worksheetSectionTitle(groupId: string, field: Field) {
  const label = field.label.toLowerCase();

  if (groupId === "reservoir") {
    if (/^(type-well|custom |target recovery|pool area|well drainage)/.test(label))
      return "Production Forecast Parameters";
    if (/^(associated |initial water|water exponential)/.test(label))
      return "Associated Fluids";
    if (/^(true vertical|perforating|stimulation)/.test(label))
      return "Wellbore and Completion Design";
    return "Primary Fluid & Reservoir Parameters";
  }

  if (groupId === "costs") {
    if (/^vertical drilling unit cost/.test(label)) return "Vertical drilling";
    if (/^lateral drilling unit cost/.test(label)) return "Lateral drilling";
    return "Other cost assumptions";
  }

  if (groupId === "opex")
    return /sales price|price escalation/.test(label)
      ? "Commodity Price and Escalation"
      : "Opex Parameters";

  if (groupId === "fiscal")
    return /regional cit|selected cit|tax rate/.test(label)
      ? "Regional CIT Rates"
      : /multiplier/.test(label)
        ? "Scenario Builder Sensitivity Multipliers"
        : "Fiscal Model Terms";

  return "Inputs";
}

export function buildWorksheetInputSections(
  groupId: string,
  fields: Field[],
  inputs: InputValues,
  presetValues?: ReadonlyMap<string, string | number>,
): WorksheetInputSection[] {
  const sections: WorksheetInputSection[] = [];
  let rowNumber = 0;

  for (const field of fields) {
    const title = worksheetSectionTitle(groupId, field);
    let section = sections[sections.length - 1];
    if (!section || section.title !== title) {
      section = { id: `${groupId}-${sections.length}`, title, rows: [] };
      sections.push(section);
    }
    const presetValue = presetValues?.get(field.id);
    section.rows.push({
      rowNumber: ++rowNumber,
      field,
      value: presetValue !== undefined ? presetValue : inputs[field.id],
      readOnly: presetValue !== undefined,
    });
  }

  return sections;
}
