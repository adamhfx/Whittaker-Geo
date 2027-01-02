"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertCircle, ListChecks, X } from "lucide-react";
import { buildScheduleReview } from "@/lib/schedule-review";
import type { Field, InputValues } from "@/lib/types";
import "./schedule-review.css";

export function ScheduleReview({ fields, inputs, numericDrafts, onLocateField, disabled, setValue, setNumericDraft, finishNumericDraft }: {
  fields: Field[];
  inputs: InputValues;
  numericDrafts: Record<string, string>;
  onLocateField: (id: string) => void;
  disabled: boolean;
  setValue: (id: string, value: string | number | null) => void;
  setNumericDraft: (id: string, rawValue: string) => void;
  finishNumericDraft: (id: string, rawValue: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState("all");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [editedYears, setEditedYears] = useState<Set<number>>(() => new Set());
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activityRef = useRef<HTMLSelectElement>(null);
  const locatingRef = useRef(false);
  const initializedActivity = useRef(false);
  const id = useId();
  const review = useMemo(() => buildScheduleReview(fields, inputs, numericDrafts), [fields, inputs, numericDrafts]);
  const selectedActivity = activity === "all" || review.activities.some((item) => item.key === activity) ? activity : "all";
  const activities = review.activities.filter((item) => selectedActivity === "all" || item.key === selectedActivity);
  const activityKeys = new Set(activities.map((item) => item.key));
  const yearHasIssues = (year: typeof review.years[number]) => year.cells.some((cell) => activityKeys.has(cell.activityKey) && cell.issues.length > 0);
  // Keep the active row in place while the user corrects it, including every
  // keystroke and Tab movement. Refreshing the filter removes resolved rows.
  const years = review.years.filter((year) => !issuesOnly || yearHasIssues(year) || editedYears.has(year.year));
  const resolvedYears = issuesOnly ? years.filter((year) => editedYears.has(year.year) && !yearHasIssues(year)).length : 0;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [open]);

  function close() {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && dialogRef.current?.contains(active)) active.blur();
    dialogRef.current?.close();
    setOpen(false);
  }

  function openReview() {
    setEditedYears(new Set());
    if (!initializedActivity.current) {
      initializedActivity.current = true;
      if (window.matchMedia("(max-width: 700px)").matches) {
        const preferred = review.activities.find((item) => /producer wells/i.test(item.label)) ?? review.activities[0];
        if (preferred) setActivity(preferred.key);
      }
    }
    setOpen(true);
  }

  function pinEditingYear(year: number) {
    if (!issuesOnly) return;
    setEditedYears((previous) => previous.has(year) ? previous : new Set([...previous, year]));
  }

  function selectActivity(value: string) {
    setActivity(value);
    setEditedYears(new Set());
  }

  function locate(field: Field) {
    locatingRef.current = true;
    close();
    window.requestAnimationFrame(() => onLocateField(field.id));
  }

  const firstMilestone = fields.find((field) => field.type === "milestone");
  const milestoneActivity = review.years.flatMap((year) => year.cells).find((cell) => cell.field?.id === firstMilestone?.id)?.activityKey;
  return (
    <>
      <section className="schedule-review-entry" aria-labelledby={`${id}-entry`}>
        <div>
          <h4 id={`${id}-entry`}><ListChecks size={18} aria-hidden="true" />Scan your schedule</h4>
          <p>Compare {disabled ? "all" : "and edit all"} {review.years.length} years together in one grid.</p>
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
              <p id={`${id}-intro`}>{disabled ? "Review the schedule here. These inputs are read-only for your account." : "Edit values directly here. Changes also appear in the year inputs; use the calculator’s Save controls to keep them."}</p>
            </div>
            <button type="button" className="btn ghost" aria-label="Close schedule review" onClick={close} autoFocus><X size={17} aria-hidden="true" /><span>Done</span></button>
          </header>
          {open && <>
            <div className="schedule-review-dialog__controls">
              <label className="schedule-review-dialog__activity" htmlFor={`${id}-activity`}>
                <span>Activity</span>
                <select ref={activityRef} id={`${id}-activity`} className="select" aria-label="Activity" value={selectedActivity} onChange={(event) => selectActivity(event.target.value)}>
                  <option value="all">All activities</option>
                  {review.activities.map((item) => <option key={item.key} value={item.key}>{item.label}{item.unit && item.unit !== "marker" ? ` (${item.unit})` : ""}</option>)}
                </select>
              </label>
              <label className="schedule-review-dialog__issues-toggle"><input type="checkbox" checked={issuesOnly} onChange={(event) => { setIssuesOnly(event.target.checked); setEditedYears(new Set()); }} /><span>Only years needing attention</span></label>
              {resolvedYears > 0 && <button type="button" className="btn ghost schedule-review-dialog__refresh" onClick={() => { setEditedYears(new Set()); activityRef.current?.focus(); }}>Refresh issue filter</button>}
              <p className="schedule-review-dialog__count" role="status">{years.length} of {review.years.length} years{resolvedYears > 0 && <> · {resolvedYears} updated</>}</p>
            </div>
            {review.milestoneIssue && <div className="schedule-review-dialog__notice" role="status">
              <AlertCircle size={17} aria-hidden="true" /><p>{review.milestoneIssue}</p>
              {milestoneActivity && <button type="button" className="btn" onClick={() => { selectActivity(milestoneActivity); setIssuesOnly(false); }}>Review facilities years</button>}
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
                      {issuesOnly && editedYears.has(year.year) && issueCount === 0 && <span className="schedule-review-table__updated">Updated</span>}
                    </th>
                    {cells.map((cell, index) => {
                      const item = activities[index];
                      const issueId = `${id}-issue-${year.year}-${index}`;
                      const field = cell.field;
                      const inputLabel = `Year ${year.year}, ${item.label}`;
                      const describedBy = cell.issues.length ? issueId : undefined;
                      return <td role="cell" key={cell.activityKey} headers={`${id}-year-${year.year} ${id}-activity-${index}`} data-invalid={cell.issues.length > 0 || undefined}>
                        <span className="schedule-review-table__mobile-label" aria-hidden="true">{item.label}{item.unit && item.unit !== "marker" && <small>{item.unit}</small>}</span>
                        {!field ? <span className="schedule-review-table__na" aria-label="Not applicable">—</span>
                          : field.type === "milestone" ? <label className="schedule-review-table__milestone">
                            <input type="radio" name={`${id}-${field.radioGroup || "facilities-completion"}`} checked={cell.value === "X"} disabled={disabled}
                              aria-label={inputLabel} aria-invalid={cell.issues.length > 0 || undefined} aria-describedby={describedBy}
                              onFocus={() => pinEditingYear(year.year)} onChange={() => { pinEditingYear(year.year); setValue(field.id, "X"); }} />
                            <span>{cell.value === "X" ? "Selected" : "Select"}</span>
                          </label>
                          : field.type === "select" ? <select className="schedule-review-table__input" disabled={disabled} value={inputs[field.id] ?? ""}
                            aria-label={inputLabel} aria-invalid={cell.issues.length > 0 || undefined} aria-describedby={describedBy}
                            onFocus={() => pinEditingYear(year.year)} onChange={(event) => { pinEditingYear(year.year); setValue(field.id, event.target.value); }}>
                            <option value="">Select…</option>{field.options?.map((option) => <option key={option} value={option}>{field.optionLabels?.[option] || option}</option>)}
                          </select>
                          : <input type="text" className="schedule-review-table__input" disabled={disabled} value={field.type === "number" ? numericDrafts[field.id] ?? inputs[field.id] ?? "" : inputs[field.id] ?? ""}
                            placeholder={field.type === "number" ? "0" : undefined}
                            inputMode={field.type === "number" ? "decimal" : undefined}
                            aria-label={inputLabel} aria-invalid={cell.issues.length > 0 || undefined} aria-describedby={describedBy}
                            onFocus={() => pinEditingYear(year.year)}
                            onChange={(event) => { pinEditingYear(year.year); if (field.type === "number") setNumericDraft(field.id, event.target.value); else setValue(field.id, event.target.value || null); }}
                            onBlur={field.type === "number" ? (event) => finishNumericDraft(field.id, event.target.value) : undefined} />}
                        {cell.issues.length > 0 && <span id={issueId} className="schedule-review-table__issue">{cell.issues.join(" ")}</span>}
                      </td>;
                    })}
                  </tr>;
                })}</tbody>
              </table> : <div className="schedule-review-dialog__empty"><p>No years need attention for this activity selection.</p><button type="button" className="btn" onClick={() => setIssuesOnly(false)}>Show all {review.years.length} years</button></div>}
            </div>
            <footer className="schedule-review-dialog__footer">Checks highlight invalid entries. Compare values to spot an unintended amount or year.{resolvedYears > 0 && " Updated rows stay visible until you refresh the issue filter."}</footer>
          </>}
        </section>
      </dialog>
    </>
  );
}
