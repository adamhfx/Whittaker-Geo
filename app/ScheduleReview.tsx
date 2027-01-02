"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertCircle, ListChecks, X } from "lucide-react";
import { buildScheduleReview, type ScheduleReviewCell } from "@/lib/schedule-review";
import type { Field, InputValues } from "@/lib/types";
import "./schedule-review.css";

function cellValue(cell: ScheduleReviewCell): string {
  if (!cell.field) return "—";
  if (cell.field.type === "milestone") {
    if (cell.value === "X") return "Selected";
    return cell.value == null || cell.value === "" ? "Not selected" : String(cell.value);
  }
  if (cell.raw !== undefined) return cell.raw.trim() === "" ? "0" : cell.raw;
  return String(cell.value ?? 0);
}

export function ScheduleReview({ fields, inputs, numericDrafts, onLocateField }: {
  fields: Field[];
  inputs: InputValues;
  numericDrafts: Record<string, string>;
  onLocateField: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState("all");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const locatingRef = useRef(false);
  const initializedActivity = useRef(false);
  const id = useId();
  const review = useMemo(() => buildScheduleReview(fields, inputs, numericDrafts), [fields, inputs, numericDrafts]);
  const selectedActivity = activity === "all" || review.activities.some((item) => item.key === activity) ? activity : "all";
  const activities = review.activities.filter((item) => selectedActivity === "all" || item.key === selectedActivity);
  const activityKeys = new Set(activities.map((item) => item.key));
  const years = review.years.filter((year) => !issuesOnly || year.cells.some((cell) => activityKeys.has(cell.activityKey) && cell.issues.length > 0));

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [open]);

  function close() {
    dialogRef.current?.close();
    setOpen(false);
  }

  function openReview() {
    if (!initializedActivity.current) {
      initializedActivity.current = true;
      if (window.matchMedia("(max-width: 700px)").matches) {
        const preferred = review.activities.find((item) => /producer wells/i.test(item.label)) ?? review.activities[0];
        if (preferred) setActivity(preferred.key);
      }
    }
    setOpen(true);
  }

  function locate(field: Field) {
    locatingRef.current = true;
    close();
    window.requestAnimationFrame(() => onLocateField(field.id));
  }

  const firstMilestone = fields.find((field) => field.type === "milestone");
  return (
    <>
      <section className="schedule-review-entry" aria-labelledby={`${id}-entry`}>
        <div>
          <h4 id={`${id}-entry`}><ListChecks size={18} aria-hidden="true" />Scan your schedule</h4>
          <p>Compare all {review.years.length} years together and jump straight to any input.</p>
          {review.issueCount > 0 && <span className="schedule-review-entry__issue"><AlertCircle size={14} aria-hidden="true" />{review.issueCount} {review.issueCount === 1 ? "issue" : "issues"} to review</span>}
        </div>
        <button ref={triggerRef} type="button" className="btn" aria-haspopup="dialog" aria-controls={`${id}-dialog`} aria-expanded={open} onClick={openReview}>
          Review all {review.years.length} years
        </button>
      </section>
      <dialog ref={dialogRef} id={`${id}-dialog`} className="schedule-review-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-intro`}
        onCancel={(event) => { event.preventDefault(); close(); }}
        onClose={() => {
          setOpen(false);
          const locating = locatingRef.current;
          locatingRef.current = false;
          if (!locating) window.requestAnimationFrame(() => {
            if (!dialogRef.current?.open && triggerRef.current?.isConnected) triggerRef.current.focus({ preventScroll: true });
          });
        }}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
        <section className="schedule-review-dialog__panel">
          <header className="schedule-review-dialog__header">
            <div>
              <h2 id={`${id}-title`}>Review development schedule</h2>
              <p id={`${id}-intro`}>Select a value to go straight to that input. Filter by activity to compare one item across all years.</p>
            </div>
            <button type="button" className="btn ghost" aria-label="Close schedule review" onClick={close} autoFocus><X size={17} aria-hidden="true" /><span>Close</span></button>
          </header>
          {open && <>
            <div className="schedule-review-dialog__controls">
              <label className="schedule-review-dialog__activity" htmlFor={`${id}-activity`}>
                <span>Activity</span>
                <select id={`${id}-activity`} className="select" aria-label="Activity" value={selectedActivity} onChange={(event) => setActivity(event.target.value)}>
                  <option value="all">All activities</option>
                  {review.activities.map((item) => <option key={item.key} value={item.key}>{item.label}{item.unit && item.unit !== "marker" ? ` (${item.unit})` : ""}</option>)}
                </select>
              </label>
              <label className="schedule-review-dialog__issues-toggle"><input type="checkbox" checked={issuesOnly} onChange={(event) => setIssuesOnly(event.target.checked)} /><span>Only years needing attention</span></label>
              <p className="schedule-review-dialog__count" role="status">{years.length} of {review.years.length} years</p>
            </div>
            {review.milestoneIssue && <div className="schedule-review-dialog__notice" role="status">
              <AlertCircle size={17} aria-hidden="true" /><p>{review.milestoneIssue}</p>
              {firstMilestone && <button type="button" className="btn" onClick={() => locate(firstMilestone)}>View facilities marker</button>}
            </div>}
            <div className="schedule-review-dialog__body" tabIndex={0} role="region" aria-label="Schedule review values">
              {years.length ? <table className="schedule-review-table" role="table" data-single={activities.length === 1}>
                <caption>All schedule values by project year. Blank numeric inputs calculate as 0. A dash means the activity has no input in that year.</caption>
                <thead role="rowgroup"><tr role="row"><th scope="col" id={`${id}-year`}>Year</th>{activities.map((item, index) => <th role="columnheader" scope="col" id={`${id}-activity-${index}`} key={item.key}>{item.label}{item.unit && item.unit !== "marker" && <span>{item.unit}</span>}</th>)}</tr></thead>
                <tbody role="rowgroup">{years.map((year) => {
                  const cells = year.cells.filter((cell) => activityKeys.has(cell.activityKey));
                  const first = cells.find((cell) => cell.field && cell.issues.length)?.field ?? cells.find((cell) => cell.field)?.field ?? year.cells.find((cell) => cell.field)?.field;
                  const issueCount = cells.reduce((count, cell) => count + cell.issues.length, 0);
                  return <tr role="row" key={year.year}>
                    <th role="rowheader" scope="row" id={`${id}-year-${year.year}`}>
                      <button type="button" onClick={() => first && locate(first)} aria-label={`Open Year ${year.year}`} className="schedule-review-table__year">Year {year.year}</button>
                      {issueCount > 0 && <span className="schedule-review-table__year-issue">{issueCount} {issueCount === 1 ? "issue" : "issues"}</span>}
                    </th>
                    {cells.map((cell, index) => {
                      const item = activities[index];
                      const value = cellValue(cell);
                      const issueId = `${id}-issue-${year.year}-${index}`;
                      return <td role="cell" key={cell.activityKey} headers={`${id}-year-${year.year} ${id}-activity-${index}`} data-invalid={cell.issues.length > 0 || undefined}>
                        <span className="schedule-review-table__mobile-label" aria-hidden="true">{item.label}{item.unit && item.unit !== "marker" && <small>{item.unit}</small>}</span>
                        {cell.field ? <button type="button" className={`schedule-review-table__value${cell.value === "X" ? " schedule-review-table__value--selected" : ""}`} onClick={() => locate(cell.field!)} aria-label={`Open Year ${year.year}, ${item.label}: ${value}`} aria-describedby={cell.issues.length ? issueId : undefined}>
                          <span>{value}</span>{cell.issues.length > 0 && <AlertCircle size={15} aria-hidden="true" />}
                        </button> : <span className="schedule-review-table__na" aria-label="Not applicable">—</span>}
                        {cell.issues.length > 0 && <span id={issueId} className="schedule-review-table__issue">{cell.issues.join(" ")}</span>}
                      </td>;
                    })}
                  </tr>;
                })}</tbody>
              </table> : <div className="schedule-review-dialog__empty"><p>No years need attention for this activity selection.</p><button type="button" className="btn" onClick={() => setIssuesOnly(false)}>Show all {review.years.length} years</button></div>}
            </div>
            <footer className="schedule-review-dialog__footer">Checks highlight invalid entries. Compare the values to spot valid numbers entered incorrectly or in the wrong year.</footer>
          </>}
        </section>
      </dialog>
    </>
  );
}
