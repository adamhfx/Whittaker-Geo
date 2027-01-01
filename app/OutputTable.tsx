"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatOutputValue, type OutputSheet } from "@/lib/live-calculation";
import { annualTables, type AnnualTable } from "@/lib/output-table";
import { RawOutputTable } from "./RawOutputTable";
import "./output-table.css";

type ColumnBand =
  | { key: string; kind: "year"; columns: AnnualTable["columns"] }
  | { key: string; kind: "group"; group: AnnualTable["groups"][number]; columns: AnnualTable["columns"] }
  | { key: string; kind: "unassigned"; columns: AnnualTable["columns"] };

function columnBands(table: AnnualTable, columns: AnnualTable["columns"]): ColumnBand[] {
  const bands: ColumnBand[] = [];

  for (const column of columns) {
    if (column.column === table.yearColumn) {
      bands.push({ key: `year-${column.column}`, kind: "year", columns: [column] });
      continue;
    }

    const group = table.groups.find((candidate) => candidate.columns.includes(column.column));
    const previous = bands[bands.length - 1];
    if (group && previous?.kind === "group" && previous.group.id === group.id) {
      previous.columns.push(column);
    } else if (!group && previous?.kind === "unassigned") {
      previous.columns.push(column);
    } else if (group) {
      bands.push({ key: `group-${group.id}-${column.column}`, kind: "group", group, columns: [column] });
    } else {
      bands.push({ key: `unassigned-${column.column}`, kind: "unassigned", columns: [column] });
    }
  }

  return bands;
}

export function OutputTable({ sheet, label }: { sheet: OutputSheet; label: string }) {
  const blocks = useMemo(() => annualTables(sheet), [sheet]);
  const [block, setBlock] = useState(0);
  const activeBlock = blocks[block] ? block : 0;
  const model = blocks[activeBlock];
  const [groupId, setGroupId] = useState("");
  const [allCells, setAllCells] = useState(false);
  const tableSelectId = useId();
  const groupSelectId = useId();
  const content = useRef<HTMLTableElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const horizontalScroll = useRef(0);
  const previousSelection = useRef<{ block: number; groupId: string } | null>(null);
  const [width, setWidth] = useState(0);

  const selectedGroup = model && groupId !== "all"
    ? model.groups.find((group) => group.id === groupId) ?? model.groups[0]
    : undefined;
  const effectiveGroupId = groupId === "all" ? "all" : selectedGroup?.id ?? "all";
  const columns = model?.columns.filter((item) =>
    !selectedGroup || item.column === model.yearColumn || selectedGroup.columns.includes(item.column),
  ) ?? [];
  const bands = model && model.groups.length > 1 ? columnBands(model, columns) : [];
  const hasGroupBands = bands.length > 0;
  const periodYears = model?.rows.flatMap((row) => {
    const value = row.find((cell) => cell.column === model.yearColumn)?.value;
    return typeof value === "number" && Number.isFinite(value) ? [value] : [];
  }) ?? [];

  useEffect(() => {
    const previous = previousSelection.current;
    if (previous && (previous.block !== activeBlock || previous.groupId !== effectiveGroupId)) {
      horizontalScroll.current = 0;
    }
    previousSelection.current = { block: activeBlock, groupId: effectiveGroupId };

    const region = viewport.current;
    const table = content.current;
    if (!region || !table) return;

    region.scrollLeft = horizontalScroll.current;
    if (top.current) top.current.scrollLeft = horizontalScroll.current;
    const measure = () => {
      setWidth(table.scrollWidth > region.clientWidth + 1 ? table.scrollWidth : 0);
      horizontalScroll.current = region.scrollLeft;
      if (top.current) top.current.scrollLeft = region.scrollLeft;
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    observer.observe(table);
    return () => observer.disconnect();
  }, [sheet, activeBlock, effectiveGroupId, allCells]);

  const sync = (source: HTMLDivElement, target: HTMLDivElement | null) => {
    horizontalScroll.current = source.scrollLeft;
    if (target && Math.abs(target.scrollLeft - source.scrollLeft) > 1) {
      target.scrollLeft = source.scrollLeft;
    }
  };

  if (!model) return <RawOutputTable sheet={sheet} label={label} />;

  return (
    <div className="annual-output">
      <div className="annual-output__controls">
        {!allCells && blocks.length > 1 && (
          <label htmlFor={tableSelectId}>
            Table
            <select
              id={tableSelectId}
              className="select"
              value={activeBlock}
              onChange={(event) => {
                const nextBlock = Number(event.target.value);
                setBlock(nextBlock);
                setGroupId(blocks[nextBlock]?.groups[0]?.id ?? "all");
              }}
            >
              {blocks.map((item, index) => (
                <option value={index} key={item.yearColumn}>{item.label}</option>
              ))}
            </select>
          </label>
        )}
        {!allCells && model.groups.length > 0 && (
          <label htmlFor={groupSelectId}>
            Column group
            <select
              id={groupSelectId}
              className="select"
              value={effectiveGroupId}
              onChange={(event) => setGroupId(event.target.value)}
            >
              <option value="all">All annual columns ({model.columns.length})</option>
              {model.groups.map((group) => (
                <option key={group.id} value={group.id}>{group.label}</option>
              ))}
            </select>
          </label>
        )}
        {!allCells && (
          <button
            type="button"
            className="btn annual-output__reset-position"
            onClick={() => viewport.current?.scrollTo({ top: 0, behavior: "instant" })}
          >
            Back to first year
          </button>
        )}
        <button type="button" className="btn" aria-pressed={allCells} onClick={() => setAllCells((value) => !value)}>
          {allCells ? "Back to annual table" : "View all output cells"}
        </button>
      </div>

      {allCells ? <RawOutputTable sheet={sheet} label={label} /> : <>
        <p className="small annual-output__context" role="status" aria-live="polite">
          <strong>{model.label}</strong> · Showing {columns.length} of {model.columns.length} columns · {model.rows.length} rows
          {periodYears.length > 0 && <> · Full period: years {Math.min(...periodYears)}–{Math.max(...periodYears)}</>}
          {selectedGroup && <> · {selectedGroup.label}</>}
        </p>
        <p className="small annual-output__hint">Year and column headings stay visible as you scroll. The Excel export includes every output column.</p>
        <div
          className="annual-output__top-scroll"
          ref={top}
          hidden={!width}
          role="region"
          tabIndex={0}
          aria-label={`Top horizontal scrollbar for ${label}`}
          onScroll={(event) => sync(event.currentTarget, viewport.current)}
        >
          <div style={{ width, height: 1 }} />
        </div>
        <div
          className="annual-output__viewport"
          ref={viewport}
          tabIndex={0}
          role="region"
          aria-label={`Scrollable ${label} output values`}
          onScroll={(event) => sync(event.currentTarget, top.current)}
        >
          <table className="annual-output__table" ref={content} aria-label={`${label} output values`}>
            {hasGroupBands && bands.map((band) => (
              <colgroup key={band.key} span={band.columns.length} />
            ))}
            <thead>
              {hasGroupBands && (
                <tr className="annual-output__group-band">
                  {bands.map((band) => band.kind === "year" ? (
                    <th scope="col" rowSpan={2} key={band.key} className="is-year">
                      {band.columns[0].label}
                      {band.columns[0].unit && <span>{band.columns[0].unit}</span>}
                    </th>
                  ) : band.kind === "group" ? (
                    <th scope="colgroup" colSpan={band.columns.length} key={band.key} className="annual-output__group-heading">
                      {band.group.label}
                    </th>
                  ) : (
                    <th scope="colgroup" colSpan={band.columns.length} key={band.key} className="annual-output__group-heading is-empty" aria-hidden="true" />
                  ))}
                </tr>
              )}
              <tr>
                {columns.filter((item) => !hasGroupBands || item.column !== model.yearColumn).map((item) => (
                  <th scope="col" key={item.column} className={item.column === model.yearColumn ? "is-year" : ""}>
                    {item.label}
                    {item.unit && <span>{item.unit}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((item) => {
                    const cell = row.find((value) => value.column === item.column);
                    const value = cell ? formatOutputValue(cell.value, cell.format) : "";
                    return item.column === model.yearColumn ? (
                      <th scope="row" key={item.column} className="annual-output__row-heading is-year">{value}</th>
                    ) : (
                      <td key={item.column}>{value}</td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
