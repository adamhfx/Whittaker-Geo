"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Calculator, LoaderCircle, RotateCw } from "lucide-react";
import type { InputValues, Manifest } from "@/lib/types";
import {
  type LiveCalculationResult,
  type OutputView,
} from "@/lib/live-calculation";
import { OutputPresentation } from "./OutputPresentation";
import { OutputTable } from "./OutputTable";
import { HelpDialog } from "./HelpDialog";
import { CurrentResultExportButton } from "./CurrentResultExportButton";
import {
  useLiveCalculation,
  type SavedCalculationBaseline,
} from "./useLiveCalculation";
import "./live-calculation.css";

type LiveManifest = Manifest & { outputViews?: OutputView[] };
type LiveHelp = { outputViews?: Record<string, string> };
export type LiveCalculationSnapshot = {
  result: LiveCalculationResult | null;
  isStale: boolean;
};

type LiveCalculationProps = {
  manifest: LiveManifest;
  inputs: InputValues;
  enabled: boolean;
  blockedReason?: string;
  help?: LiveHelp;
  endpoint?: string;
  reviewMode?: boolean;
  pendingEdits?: boolean;
  baseline?: SavedCalculationBaseline;
  onReviewInput?: (id: string) => void;
  onRestoreInputs?: (inputs: InputValues) => void;
  onSnapshotChange?: (snapshot: LiveCalculationSnapshot) => void;
};

export function LiveCalculation({
  manifest,
  inputs,
  enabled,
  blockedReason,
  help,
  endpoint,
  reviewMode = false,
  pendingEdits = false,
  baseline,
  onReviewInput,
  onRestoreInputs,
  onSnapshotChange,
}: LiveCalculationProps) {
  const live = useLiveCalculation({
    manifest,
    inputs,
    enabled,
    endpoint,
    baseline,
  });
  const result = live.result;
  const effectiveIsStale =
    live.isStale || Boolean(result && pendingEdits);
  const titleId = useId();
  const isUpdating = live.status === "updating";
  const [longWait, setLongWait] = useState(false);
  const lastNotifiedSnapshot = useRef<LiveCalculationSnapshot | null>(null);
  const canRetryInputDependentError =
    live.status === "error" &&
    !live.canRetry &&
    !!live.diagnosis?.workingInputs &&
    live.diagnosis.changes.length === 0;
  const reviewInputId = live.status === "error" && !live.canRetry && onReviewInput
    ? live.diagnosis?.changes[0]?.id
    : undefined;
  const actionDisabled =
    live.status === "invalid" ||
    live.status === "updating" ||
    (live.status === "error" &&
      !live.canRetry &&
      !canRetryInputDependentError &&
      !reviewInputId);
  const snapshot = useMemo(
    () => ({ result: live.result, isStale: effectiveIsStale }),
    [effectiveIsStale, live.result],
  );

  useEffect(() => {
    if (!onSnapshotChange) return;
    const previous = lastNotifiedSnapshot.current;
    if (
      previous &&
      previous.result === snapshot.result &&
      previous.isStale === snapshot.isStale
    ) return;
    lastNotifiedSnapshot.current = snapshot;
    onSnapshotChange(snapshot);
  }, [onSnapshotChange, snapshot]);

  useEffect(() => {
    if (!isUpdating) {
      setLongWait(false);
      return;
    }

    setLongWait(false);
    const timer = window.setTimeout(() => setLongWait(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [isUpdating]);

  return (
    <section
      className="card live-calculation"
      aria-labelledby={titleId}
      aria-busy={isUpdating}
    >
      <div className="live-calculation__toolbar">
      <header className="live-calculation__header">
        <div>
          <div className="eyebrow">
            {reviewMode ? manifest.releaseStatus === "approved" ? "Local calculation preview" : "Local model review" : "Calculation results"}
          </div>
          <h2 id={titleId}>Results</h2>
        </div>
        <div className="live-calculation__header-actions">
          {result && enabled && !reviewMode && (
            <CurrentResultExportButton
              calculatorId={manifest.id}
              calculatorVersion={result.calculatorVersion}
              inputs={inputs}
              isStale={effectiveIsStale}
            />
          )}
          {live.status !== "blocked" && (
            <button
              type="button"
              className="btn primary live-calculation__action"
              onClick={reviewInputId ? () => onReviewInput?.(reviewInputId) : live.calculate}
              disabled={actionDisabled}
            >
              {isUpdating ? (
                <LoaderCircle className="live-calculation__action-spinner" aria-hidden="true" />
              ) : (
                <Calculator aria-hidden="true" />
              )}
              {isUpdating
                ? "Calculating…"
                : live.status === "error"
                  ? live.canRetry || canRetryInputDependentError
                    ? "Retry calculation"
                    : "Review inputs"
                  : result
                    ? "Update results"
                    : "Calculate results"}
            </button>
          )}
        </div>
      </header>

      {result && effectiveIsStale && (
        <div className="live-calculation__message is-stale" role="status" aria-live="polite">
          <strong>Inputs changed.</strong>
          <span>
            {live.status === "blocked"
              ? "The outputs below show the last successful calculation and are read-only in this session."
              : "The outputs below show the last successful calculation. Click Update results when your edits are ready."}
          </span>
        </div>
      )}

      <LiveStatus
        live={live}
        blockedReason={blockedReason}
        result={result}
        isStale={effectiveIsStale}
        longWait={longWait}
        onReviewInput={onReviewInput}
        onRestoreInputs={onRestoreInputs}
      />
      </div>

      {result && (
        <WorkbookOutputs result={result} manifest={manifest} help={help} />
      )}
    </section>
  );
}

/** Renders saved output-only results without triggering another calculation. */
export function WorkbookOutputs({
  result,
  manifest,
  help,
}: {
  result: Pick<LiveCalculationResult, "outputSheets" | "summary" | "charts">;
  manifest: LiveManifest;
  help?: LiveHelp;
}) {
  const [selectedViewId, setSelectedViewId] = useState("");
  const outputBody = useRef<HTMLDivElement>(null);
  const outputHeadingId = useId();
  const views = useMemo(() => {
    const available = new Set(result.outputSheets.map((sheet) => sheet.name));
    const listedViews = manifest.outputViews
      ? manifest.outputViews.filter((view) => available.has(view.sheet))
      : result.outputSheets.map((sheet) => ({
      id: sheet.name,
      name: sheet.name,
      sheet: sheet.name,
    }));
    return [
      ...listedViews.filter((view) => view.id === "executive-dashboard"),
      ...listedViews.filter((view) => view.id !== "executive-dashboard"),
    ];
  }, [manifest.outputViews, result.outputSheets]);
  const activeView =
    views.find((view) => view.id === selectedViewId) ??
    views.find((view) => view.id === "executive-dashboard") ??
    views[0];
  const activeSheet = activeView
    ? (result.outputSheets.find((sheet) => sheet.name === activeView.sheet) ??
      null)
    : null;
  const helpText = activeView ? help?.outputViews?.[activeView.id] : undefined;
  const isExecutiveDashboard = activeView?.id === "executive-dashboard";

  useEffect(() => {
    outputBody.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [activeView?.id]);

  function jumpToCharts() {
    const body = outputBody.current;
    const heading = body?.querySelector<HTMLElement>(".output-presentation__charts-heading h4");
    if (!body || !heading) return;
    if (getComputedStyle(body).overflowY === "auto") {
      body.scrollTo({ top: body.scrollTop + heading.getBoundingClientRect().top - body.getBoundingClientRect().top - 16, behavior: "instant" });
    } else {
      const toolbar = body.closest(".app--calculator")?.querySelector<HTMLElement>(".calculator-toolbar");
      const sticky = toolbar && ["fixed", "sticky"].includes(getComputedStyle(toolbar).position);
      heading.style.scrollMarginTop = `${sticky ? toolbar.getBoundingClientRect().height + 16 : 16}px`;
      heading.scrollIntoView({ block: "start", behavior: "instant" });
    }
    heading.focus({ preventScroll: true });
  }

  if (!activeView || !activeSheet) {
    return (
      <p className="live-calculation__empty">
        This result has no displayable output tabs.
      </p>
    );
  }

  return (
    <div className="live-calculation__results">
      <div
        className="live-calculation__tabs"
        role="group"
        aria-label="Output tabs"
      >
        {views.map((view) => (
          <button
            key={view.id}
            type="button"
            className={
              "live-calculation__tab" +
              (view.id === activeView.id ? " is-active" : "")
            }
            aria-pressed={view.id === activeView.id}
            aria-controls={outputHeadingId + "-body"}
            onClick={() => setSelectedViewId(view.id)}
          >
            {view.name}
          </button>
        ))}
        {isExecutiveDashboard && !!result.charts?.length && <button type="button" className="live-calculation__jump" onClick={jumpToCharts} aria-controls={outputHeadingId + "-body"}>Jump to charts</button>}
      </div>
      <div className="live-calculation__output-body" ref={outputBody} id={outputHeadingId + "-body"} role="region" aria-labelledby={outputHeadingId} tabIndex={0}>
      <div className={"live-calculation__output-heading" + (helpText ? "" : " is-visually-hidden")}>
        <h3 id={outputHeadingId}>{activeView.name}</h3>
        {helpText && (
          <HelpDialog
            title={activeView.name}
            body={helpText}
            triggerLabel={`Help for ${activeView.name} outputs`}
          />
        )}
      </div>
      {isExecutiveDashboard && (result.summary?.length || result.charts?.length) ? (
        <OutputPresentation summary={result.summary} charts={result.charts} />
      ) : null}
      {isExecutiveDashboard ? (
        <details className="live-calculation__raw-output">
          <summary>Detailed output cells</summary>
          <OutputTable sheet={activeSheet} label={activeView.name} />
        </details>
      ) : (
        <OutputTable sheet={activeSheet} label={activeView.name} />
      )}
      </div>
    </div>
  );
}

function LiveStatus({
  live,
  blockedReason,
  result,
  isStale,
  longWait,
  onReviewInput,
  onRestoreInputs,
}: {
  live: ReturnType<typeof useLiveCalculation>;
  blockedReason?: string;
  result: LiveCalculationResult | null;
  isStale: boolean;
  longWait: boolean;
  onReviewInput?: (id: string) => void;
  onRestoreInputs?: (inputs: InputValues) => void;
}) {
  if (live.status === "success") {
    if (isStale) return null;
    return (
      <p className="live-calculation__message" role="status" aria-live="polite">
        Results are current for these inputs.
        {result && (
          <span className="live-calculation__duration">
            Updated in {result.durationSeconds.toFixed(2)} seconds.
          </span>
        )}
      </p>
    );
  }

  if (live.status === "blocked") {
    return (
      <div className="live-calculation__message is-blocked" role="status">
        {blockedReason || "Live calculations are unavailable in this session."}
      </div>
    );
  }

  if (live.status === "invalid") {
    const visibleErrors = live.errors.slice(0, 5);
    return (
      <div
        className="live-calculation__message is-invalid"
        role="status"
        aria-live="polite"
        tabIndex={0}
      >
        <p>Complete the required inputs before calculating.</p>
        <ul>
          {visibleErrors.map((message, index) => (
            <li key={`${index}-${message}`}>{message}</li>
          ))}
        </ul>
        {live.errors.length > visibleErrors.length && (
          <p className="live-calculation__more-errors">
            And {live.errors.length - visibleErrors.length} more input checks
            need attention.
          </p>
        )}
      </div>
    );
  }

  if (live.status === "idle") {
    if (live.result && isStale) return null;
    return (
      <p className="live-calculation__message" role="status" aria-live="polite">
        No results have been calculated for these inputs yet. Click Calculate
        results when you’re ready.
      </p>
    );
  }

  if (live.status === "updating") {
    return (
      <div
        className="live-calculation__message is-updating"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <LoaderCircle
          className="live-calculation__spinner"
          aria-hidden="true"
        />
        <div className="live-calculation__updating-copy">
          <strong>Calculating...</strong>
          <span>
            {longWait
              ? "The first calculation after inactivity can take one to two minutes. Changing inputs cancels this request."
              : "Changing inputs cancels this request. Run the calculation again when the new values are ready."}
          </span>
        </div>
      </div>
    );
  }

  if (!live.canRetry) {
    const changes = live.diagnosis?.changes ?? [];
    const workingInputs = live.diagnosis?.workingInputs;
    const changeList = (items: typeof changes) => (
      <ul className="live-calculation__input-changes">
        {items.map((change) => (
          <li key={change.id}>
            <div><strong>{change.label}</strong>
              <span>{change.previous} <span aria-label="changed to">→</span> {change.current}</span>
              <small>{change.section}</small>
            </div>
            {onReviewInput && <button type="button" className="btn" onClick={() => onReviewInput(change.id)}
              aria-label={`Go to ${change.label}`}>Go to input</button>}
          </li>
        ))}
      </ul>
    );
    return (
      <div className="live-calculation__message is-invalid live-calculation__input-diagnosis" role="alert" tabIndex={0}>
        <strong>{changes.length === 1
          ? `Calculation stopped after changing ${changes[0].label}.`
          : "The model couldn’t calculate this combination of inputs."}</strong>
        <p>{changes.length === 1
          ? "This is the only input that differs from the last successful calculation. Review its value or restore the working inputs."
          : changes.length > 1
            ? `${changes.length} inputs changed since the last successful calculation. One value or their combination may be responsible; a single cause has not been isolated.`
            : workingInputs
              ? "These inputs match the last successful calculation, so no specific input change can be identified. Try again or report this calculation for investigation."
              : "There is no successful calculation to compare in this session, so a specific input cannot be identified yet."}</p>
        {live.diagnosis?.explanation && <div className="live-calculation__explanation">
          <h3>Why this happens</h3><p>{live.diagnosis.explanation.why}</p>
          <h3>How to fix or review it</h3><ol>{live.diagnosis.explanation.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          {live.diagnosis.explanation.reference && <a href={live.diagnosis.explanation.reference} target="_blank" rel="noreferrer">About IRR calculations</a>}
        </div>}
        {changes.length > 0 && <>
          {changeList(changes.slice(0, 6))}
          {changes.length > 6 && <details><summary>Show {changes.length - 6} more changed inputs</summary>{changeList(changes.slice(6))}</details>}
          {workingInputs && onRestoreInputs && <button type="button" className="btn" onClick={() => onRestoreInputs({ ...workingInputs })}>
            <RotateCw size={15} aria-hidden="true" />Restore last working inputs
          </button>}
          <p className="small">Your edits are preserved. Adjust the inputs or restore the last working inputs, then update results when ready.</p>
        </>}
        {workingInputs && changes.length === 0 && <p className="small">Retry the calculation with the same inputs using the button above.</p>}
      </div>
    );
  }

  return (
    <div className="live-calculation__message is-error" role="alert">
      <span>
        {live.canRetry ? "We couldn’t update results. " : ""}{live.error || "Please try again."}
      </span>
      {live.canRetry && <span>Use Retry calculation above to try again.</span>}
    </div>
  );
}
