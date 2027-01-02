"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { AlertCircle, ListChecks } from "lucide-react";
import { buildScheduleReview } from "@/lib/schedule-review";
import type { Field, InputValues } from "@/lib/types";
import { HelpDialog } from "./HelpDialog";
import "./schedule-review.css";

export function ScheduleReview({
  fields,
  inputs,
  numericDrafts,
  reviewedInputId,
  pendingReviewInputId,
  disabled,
  setValue,
  setNumericDraft,
  finishNumericDraft,
}: {
  fields: Field[];
  inputs: InputValues;
  numericDrafts: Record<string, string>;
  reviewedInputId?: string | null;
  pendingReviewInputId?: string | null;
  disabled: boolean;
  setValue: (id: string, value: string | number | null) => void;
  setNumericDraft: (id: string, rawValue: string) => void;
  finishNumericDraft: (id: string, rawValue: string) => void;
}) {
  const [activity, setActivity] = useState("all");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [editedYears, setEditedYears] = useState<Set<number>>(() => new Set());
  const gridRef = useRef<HTMLElement>(null);
  const activityRef = useRef<HTMLSelectElement>(null);
  const id = useId();
  const review = useMemo(
    () => buildScheduleReview(fields, inputs, numericDrafts),
    [fields, inputs, numericDrafts],
  );
  const revealingInput = fields.some(
    (field) => field.id === pendingReviewInputId,
  );
  const showIssuesOnly = issuesOnly && !revealingInput;
  const selectedActivity = revealingInput
    ? "all"
    : activity === "all" ||
        review.activities.some((item) => item.key === activity)
      ? activity
      : "all";
  const activities = review.activities.filter(
    (item) => selectedActivity === "all" || item.key === selectedActivity,
  );
  const activityKeys = new Set(activities.map((item) => item.key));
  const yearHasIssues = (year: (typeof review.years)[number]) =>
    year.cells.some(
      (cell) => activityKeys.has(cell.activityKey) && cell.issues.length > 0,
    );
  // Keep the active row in place while the user corrects it, including every
  // keystroke and Tab movement. Refreshing the filter removes resolved rows.
  const years = review.years.filter(
    (year) =>
      !showIssuesOnly || yearHasIssues(year) || editedYears.has(year.year),
  );
  const resolvedYears = showIssuesOnly
    ? years.filter((year) => editedYears.has(year.year) && !yearHasIssues(year))
        .length
    : 0;

  // Results can send the user to a changed schedule input. Reveal it before
  // the workspace's existing focus/scroll handler runs.
  useEffect(() => {
    if (!pendingReviewInputId) return;
    setActivity("all");
    setIssuesOnly(false);
    setEditedYears(new Set());
  }, [pendingReviewInputId]);

  useEffect(() => {
    const grid = gridRef.current;
    const toolbar = grid
      ?.closest(".app--calculator")
      ?.querySelector<HTMLElement>(".calculator-toolbar");
    if (!grid || !toolbar) return;
    const updateOffset = () =>
      grid.style.setProperty(
        "--schedule-toolbar-offset",
        `${toolbar.getBoundingClientRect().height}px`,
      );
    updateOffset();
    const observer = new ResizeObserver(updateOffset);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  function pinEditingYear(year: number) {
    if (!issuesOnly) return;
    setEditedYears((previous) =>
      previous.has(year) ? previous : new Set([...previous, year]),
    );
  }

  function selectActivity(value: string) {
    setActivity(value);
    setEditedYears(new Set());
  }

  function advanceYear(event: KeyboardEvent<HTMLTableElement>) {
    const input = event.target;
    if (
      event.key !== "Enter" ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !(input instanceof HTMLInputElement) ||
      input.type !== "text"
    )
      return;
    event.preventDefault();
    const column = Array.from(
      event.currentTarget.querySelectorAll<HTMLInputElement>(
        "input[data-schedule-activity]:enabled",
      ),
    ).filter(
      (candidate) =>
        candidate.dataset.scheduleActivity === input.dataset.scheduleActivity,
    );
    const next = column[column.indexOf(input) + (event.shiftKey ? -1 : 1)];
    next?.focus();
    next?.select();
  }

  const firstMilestone = fields.find((field) => field.type === "milestone");
  const milestoneActivity = review.years
    .flatMap((year) => year.cells)
    .find((cell) => cell.field?.id === firstMilestone?.id)?.activityKey;
  const facilitiesYear = review.years.find((year) =>
    year.cells.some(
      (cell) => cell.field?.type === "milestone" && cell.value === "X",
    ),
  )?.year;
  const activityHelpSource =
    activities.length === 1
      ? review.years
          .flatMap((year) => year.cells)
          .find(
            (cell) =>
              cell.activityKey === activities[0].key && cell.field?.help,
          )?.field?.help
      : undefined;
  const activityHelp = activityHelpSource
    ? {
        title: activities[0].label,
        body: activityHelpSource.body.replace(/^This input:[^\n]*\n*/i, ""),
      }
    : undefined;
  return (
    <section
      ref={gridRef}
      className="schedule-grid"
      aria-label="Development schedule grid"
    >
      <header className="schedule-grid__intro">
        <h4>
          <ListChecks size={18} aria-hidden="true" />
          {review.years.length}-year schedule
        </h4>
        <p>
          {disabled
            ? "These inputs are read-only for your account."
            : "Edit values directly in the grid, then use Save or Save & run to keep your changes."}{" "}
          Filter by activity to compare one column across all years.
        </p>
        <div className="schedule-grid__summary">
          {!review.milestoneIssue && facilitiesYear && (
            <span>Facilities completion: Year {facilitiesYear}</span>
          )}
          {review.issueCount > 0 && (
            <span className="schedule-grid__issue-count">
              <AlertCircle size={14} aria-hidden="true" />
              {review.issueCount} {review.issueCount === 1 ? "issue" : "issues"}{" "}
              to review
            </span>
          )}
        </div>
      </header>
      <div className="schedule-grid__controls">
        <div className="schedule-grid__activity">
          <span>
            <label htmlFor={`${id}-activity`}>Activity</label>{" "}
            {activityHelp && (
              <HelpDialog
                {...activityHelp}
                triggerLabel={`Help for ${activities[0].label}`}
              />
            )}
          </span>
          <select
            ref={activityRef}
            id={`${id}-activity`}
            className="select"
            aria-label="Activity"
            value={selectedActivity}
            onChange={(event) => selectActivity(event.target.value)}
          >
            <option value="all">All activities</option>
            {review.activities.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
                {item.unit && item.unit !== "marker" ? ` (${item.unit})` : ""}
              </option>
            ))}
          </select>
        </div>
        <label className="schedule-grid__issues-toggle">
          <input
            type="checkbox"
            checked={issuesOnly}
            onChange={(event) => {
              setIssuesOnly(event.target.checked);
              setEditedYears(new Set());
            }}
          />
          <span>Only years needing attention</span>
        </label>
        {resolvedYears > 0 && (
          <button
            type="button"
            className="btn ghost schedule-grid__refresh"
            onClick={() => {
              setEditedYears(new Set());
              activityRef.current?.focus();
            }}
          >
            Refresh issue filter
          </button>
        )}
        <p className="schedule-grid__count" role="status">
          {years.length} of {review.years.length} years
          {resolvedYears > 0 && <> · {resolvedYears} updated</>}
        </p>
      </div>
      {review.milestoneIssue && (
        <div className="schedule-grid__notice" role="status">
          <AlertCircle size={17} aria-hidden="true" />
          <p>{review.milestoneIssue}</p>
          {milestoneActivity && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                selectActivity(milestoneActivity);
                setIssuesOnly(false);
                activityRef.current?.focus();
              }}
            >
              Choose facilities year
            </button>
          )}
        </div>
      )}
      <div className="schedule-grid__body">
        {years.length ? (
          <table
            className="schedule-review-table"
            role="table"
            data-single={activities.length === 1}
            onKeyDown={advanceYear}
          >
            <caption>
              {selectedActivity === "all"
                ? "All activities"
                : activities[0]?.label}{" "}
              by project year. Blank numeric inputs calculate as 0. A dash means
              not applicable. Select exactly one facilities completion year.
            </caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" id={`${id}-year`}>
                  Year
                </th>
                {activities.map((item, index) => (
                  <th
                    role="columnheader"
                    scope="col"
                    id={`${id}-activity-${index}`}
                    key={item.key}
                  >
                    {item.label}
                    {item.unit && item.unit !== "marker" && (
                      <span>{item.unit}</span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {years.map((year) => {
                const cells = year.cells.filter((cell) =>
                  activityKeys.has(cell.activityKey),
                );
                const issueCount = cells.reduce(
                  (count, cell) => count + cell.issues.length,
                  0,
                );
                return (
                  <tr role="row" key={year.year}>
                    <th
                      role="rowheader"
                      scope="row"
                      id={`${id}-year-${year.year}`}
                    >
                      <span className="schedule-review-table__year">
                        Year {year.year}
                      </span>
                      {issueCount > 0 && (
                        <span className="schedule-review-table__year-issue">
                          {issueCount} {issueCount === 1 ? "issue" : "issues"}
                        </span>
                      )}
                      {showIssuesOnly &&
                        editedYears.has(year.year) &&
                        issueCount === 0 && (
                          <span className="schedule-review-table__updated">
                            Updated
                          </span>
                        )}
                    </th>
                    {cells.map((cell, index) => {
                      const item = activities[index];
                      const issueId = `${id}-issue-${year.year}-${index}`;
                      const field = cell.field;
                      const inputLabel = `Year ${year.year}, ${item.label}`;
                      const reviewed = field?.id === reviewedInputId;
                      const describedBy =
                        [
                          cell.issues.length ? issueId : "",
                          reviewed ? `input-review-note-${field?.id}` : "",
                        ]
                          .filter(Boolean)
                          .join(" ") || undefined;
                      return (
                        <td
                          role="cell"
                          key={cell.activityKey}
                          id={field ? `input-review-${field.id}` : undefined}
                          tabIndex={field ? -1 : undefined}
                          className={
                            reviewed ? "model-input-review" : undefined
                          }
                          headers={`${id}-year-${year.year} ${id}-activity-${index}`}
                          data-invalid={cell.issues.length > 0 || undefined}
                        >
                          <span
                            className="schedule-review-table__mobile-label"
                            aria-hidden="true"
                          >
                            {item.label}
                            {item.unit && item.unit !== "marker" && (
                              <small>{item.unit}</small>
                            )}
                          </span>
                          {!field ? (
                            <span
                              className="schedule-review-table__na"
                              aria-label="Not applicable"
                            >
                              —
                            </span>
                          ) : field.type === "milestone" ? (
                            <label className="schedule-review-table__milestone">
                              <input
                                id={`f-${field.id}`}
                                type="radio"
                                name={`${id}-${field.radioGroup || "facilities-completion"}`}
                                checked={cell.value === "X"}
                                disabled={disabled}
                                aria-label={inputLabel}
                                aria-invalid={
                                  cell.issues.length > 0 || undefined
                                }
                                aria-describedby={describedBy}
                                onFocus={() => pinEditingYear(year.year)}
                                onChange={() => {
                                  pinEditingYear(year.year);
                                  setValue(field.id, "X");
                                }}
                              />
                              <span>
                                {cell.value === "X" ? "Selected" : "Select"}
                              </span>
                            </label>
                          ) : field.type === "select" ? (
                            <select
                              id={`f-${field.id}`}
                              className="schedule-review-table__input"
                              disabled={disabled}
                              value={inputs[field.id] ?? ""}
                              aria-label={inputLabel}
                              aria-invalid={cell.issues.length > 0 || undefined}
                              aria-describedby={describedBy}
                              onFocus={() => pinEditingYear(year.year)}
                              onChange={(event) => {
                                pinEditingYear(year.year);
                                setValue(field.id, event.target.value);
                              }}
                            >
                              <option value="">Select…</option>
                              {field.options?.map((option) => (
                                <option key={option} value={option}>
                                  {field.optionLabels?.[option] || option}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={`f-${field.id}`}
                              type="text"
                              className="schedule-review-table__input"
                              disabled={disabled}
                              value={
                                field.type === "number"
                                  ? (numericDrafts[field.id] ??
                                    inputs[field.id] ??
                                    "")
                                  : (inputs[field.id] ?? "")
                              }
                              data-schedule-activity={cell.activityKey}
                              placeholder={
                                field.type === "number" ? "0" : undefined
                              }
                              inputMode={
                                field.type === "number" ? "decimal" : undefined
                              }
                              aria-label={inputLabel}
                              aria-invalid={cell.issues.length > 0 || undefined}
                              aria-describedby={describedBy}
                              onFocus={() => pinEditingYear(year.year)}
                              onChange={(event) => {
                                pinEditingYear(year.year);
                                if (field.type === "number")
                                  setNumericDraft(field.id, event.target.value);
                                else
                                  setValue(
                                    field.id,
                                    event.target.value || null,
                                  );
                              }}
                              onBlur={
                                field.type === "number"
                                  ? (event) =>
                                      finishNumericDraft(
                                        field.id,
                                        event.target.value,
                                      )
                                  : undefined
                              }
                            />
                          )}
                          {cell.issues.length > 0 && (
                            <span
                              id={issueId}
                              className="schedule-review-table__issue"
                            >
                              {cell.issues.join(" ")}
                            </span>
                          )}
                          {reviewed && (
                            <span
                              id={`input-review-note-${field?.id}`}
                              className="model-input-review__note"
                            >
                              Changed since the last successful calculation.
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="schedule-grid__empty">
            <p>No years need attention for this activity selection.</p>
            <button
              type="button"
              className="btn"
              onClick={() => setIssuesOnly(false)}
            >
              Show all {review.years.length} years
            </button>
          </div>
        )}
      </div>
      <footer className="schedule-grid__footer">
        {!disabled &&
          "Tab moves across a year. Enter moves to the next year in the same activity; Shift + Enter moves back. "}
        Checks flag invalid entries; compare values to spot an unintended amount
        or year.
        {resolvedYears > 0 &&
          " Updated rows stay visible until you refresh the issue filter."}
      </footer>
    </section>
  );
}
