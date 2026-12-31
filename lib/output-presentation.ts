import type { LiveSummaryItem } from "./types";

export type OutputSummarySection = { name: string; items: LiveSummaryItem[] };

const SECTION_ORDER = ["Investor", "Government", "Additional investor outcomes", "Project Overview"];
const INVESTOR_METRIC_ORDER = [
  "NPV at selected discount rate",
  "IRR: Ratio",
  "Total capital investment",
];

export function chartViewBoxWidth(containerWidth: number) {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 720;
  return Math.max(320, Math.min(720, Math.round(containerWidth)));
}

function normalizedLabel(value: string) {
  return value.trim().toLocaleLowerCase();
}

function orderInvestorItems(items: LiveSummaryItem[]) {
  const priorities = new Map(INVESTOR_METRIC_ORDER.map((label, index) => [normalizedLabel(label), index]));
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const leftPriority = priorities.get(normalizedLabel(left.item.label)) ?? priorities.size;
      const rightPriority = priorities.get(normalizedLabel(right.item.label)) ?? priorities.size;
      return leftPriority - rightPriority || left.index - right.index;
    })
    .map(({ item }) => item);
}

/** Orders known dashboard sections and Investor priorities without changing source items. */
export function outputSummarySections(summary: LiveSummaryItem[]): OutputSummarySection[] {
  const sections: (OutputSummarySection & { sourceOrder: number })[] = [];
  for (const item of summary) {
    const name = item.section?.trim() || "Summary";
    let section = sections.find((candidate) => candidate.name === name);
    if (!section) {
      section = { name, items: [], sourceOrder: sections.length };
      sections.push(section);
    }
    section.items.push(item);
  }

  const sectionPriorities = new Map(SECTION_ORDER.map((name, index) => [normalizedLabel(name), index]));
  return sections
    .map((section) => ({
      ...section,
      items: normalizedLabel(section.name) === "investor" ? orderInvestorItems(section.items) : section.items,
    }))
    .sort((left, right) => {
      const leftPriority = sectionPriorities.get(normalizedLabel(left.name)) ?? SECTION_ORDER.length + left.sourceOrder;
      const rightPriority = sectionPriorities.get(normalizedLabel(right.name)) ?? SECTION_ORDER.length + right.sourceOrder;
      return leftPriority - rightPriority;
    })
    .map(({ name, items }) => ({ name, items }));
}
