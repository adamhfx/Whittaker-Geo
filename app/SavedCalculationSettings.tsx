"use client";

import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_RETENTION_POLICY,
  MAX_RETENTION_AMOUNT,
  validRetentionPolicy,
  type RetentionPolicy,
} from "@/lib/calculation-retention";
import "./saved-calculation-settings.css";

type Counts = {
  calculationCount: number;
  runCount: number;
  exportCount: number;
};

type RetentionResponse = RetentionPolicy & {
  calculationCount: number;
  expiredCount: number;
};

type SavedCalculationSettingsProps = {
  onDeleted?: () => void;
};

async function responseJson(response: Response) {
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const error = new Error(
      typeof result.error === "string" ? result.error : "Account settings could not be saved.",
    ) as Error & { status?: number; expiredCount?: number };
    error.status = response.status;
    if (typeof result.expiredCount === "number") error.expiredCount = result.expiredCount;
    throw error;
  }
  return result;
}

function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function deletionSummary(counts: Counts) {
  const details = [countLabel(counts.calculationCount, "saved calculation")];
  if (counts.runCount) details.push(countLabel(counts.runCount, "past run"));
  if (counts.exportCount) details.push(countLabel(counts.exportCount, "export file"));
  return details.join(", ");
}

export default function SavedCalculationSettings({ onDeleted }: SavedCalculationSettingsProps) {
  const [policy, setPolicy] = useState<RetentionPolicy>(DEFAULT_RETENTION_POLICY);
  const [counts, setCounts] = useState<Counts>({
    calculationCount: 0,
    runCount: 0,
    exportCount: 0,
  });
  const [expiredCount, setExpiredCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmExpired, setConfirmExpired] = useState<RetentionPolicy | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const retentionTrigger = useRef<HTMLButtonElement>(null);
  const deletionTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmDelete || confirmExpired) confirmationHeading.current?.focus();
  }, [confirmDelete, confirmExpired]);

  async function refresh() {
    const [dataResponse, retentionResponse] = await Promise.all([
      fetch("/api/account/data", { cache: "no-store" }),
      fetch("/api/account/retention", { cache: "no-store" }),
    ]);
    const [data, retention] = await Promise.all([
      responseJson(dataResponse),
      responseJson(retentionResponse),
    ]);
    setCounts({
      calculationCount: Number(data.calculationCount) || 0,
      runCount: Number(data.runCount) || 0,
      exportCount: Number(data.exportCount) || 0,
    });
    const nextPolicy: RetentionPolicy = {
      enabled: retention.enabled === true,
      amount: Number(retention.amount),
      unit: retention.unit,
    } as RetentionPolicy;
    if (validRetentionPolicy(nextPolicy)) setPolicy(nextPolicy);
    setExpiredCount(Number(retention.expiredCount) || 0);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/account/data", { cache: "no-store" }).then(responseJson),
      fetch("/api/account/retention", { cache: "no-store" }).then(responseJson),
    ])
      .then(([data, retention]) => {
        if (!active) return;
        setCounts({
          calculationCount: Number(data.calculationCount) || 0,
          runCount: Number(data.runCount) || 0,
          exportCount: Number(data.exportCount) || 0,
        });
        const nextPolicy = {
          enabled: retention.enabled === true,
          amount: Number(retention.amount),
          unit: retention.unit,
        } as RetentionPolicy;
        if (validRetentionPolicy(nextPolicy)) setPolicy(nextPolicy);
        setExpiredCount(Number(retention.expiredCount) || 0);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Account settings could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function updatePolicy(changes: Partial<RetentionPolicy>) {
    setPolicy((current) => ({ ...current, ...changes }));
    setConfirmExpired(null);
    setMessage("");
    setError("");
  }

  async function savePolicy(value: RetentionPolicy, confirm = false) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/account/retention", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...value, confirmExpired: confirm }),
      });
      const result = await responseJson(response);
      const deletedValue = result.deleted as Record<string, unknown> | undefined;
      if (deletedValue && typeof deletedValue.calculationCount === "number") {
        const removed: Counts = {
          calculationCount: deletedValue.calculationCount,
          runCount: typeof deletedValue.runCount === "number" ? deletedValue.runCount : 0,
          exportCount: typeof deletedValue.exportCount === "number" ? deletedValue.exportCount : 0,
        };
        const removedCount = removed.calculationCount;
        setMessage(
          removedCount > 0
            ? `Policy saved. Removed ${deletionSummary(removed)} that had already passed this period.`
            : "Retention preference saved.",
        );
        if (removedCount > 0) onDeleted?.();
      } else {
        setMessage("Retention preference saved.");
      }
      setConfirmExpired(null);
      await refresh();
    } catch (cause) {
      const caught = cause as Error & { status?: number; expiredCount?: number };
      if (caught.status === 409 && caught.expiredCount && caught.expiredCount > 0) {
        setConfirmDelete(false);
        setConfirmExpired(value);
        setExpiredCount(caught.expiredCount);
      } else {
        setError(caught.message || "Retention preference could not be saved.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function deleteAll() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/account/data", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const deleted = (await responseJson(response)) as Counts;
      setConfirmDelete(false);
      setMessage(`Deleted ${deletionSummary(deleted)}.`);
      await refresh();
      onDeleted?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Saved calculations could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  const policyValid = validRetentionPolicy(policy);

  return (
    <section className="card saved-calculation-settings" aria-labelledby="saved-calculation-settings-title">
      <div className="section-head saved-calculation-settings__head">
        <div>
          <h2 id="saved-calculation-settings-title">Saved calculations</h2>
          <p className="small saved-calculation-settings__intro">
            {loading
              ? "Loading saved calculation settings…"
              : `${countLabel(counts.calculationCount, "saved calculation")} in your account.`}
          </p>
        </div>
      </div>

      <div className="saved-calculation-settings__policy">
        <div>
          <label className="saved-calculation-settings__label" htmlFor="calculation-retention-mode">
            Automatic deletion
          </label>
          <p className="small saved-calculation-settings__help">
            A saved calculation and its run history and linked exports are kept until the selected age from its last save.
          </p>
        </div>
        <select
          className="select saved-calculation-settings__mode"
          id="calculation-retention-mode"
          value={policy.enabled ? "after" : "keep"}
          onChange={(event) => {
            const enabled = event.target.value === "after";
            updatePolicy({ enabled, ...(!enabled && !validRetentionPolicy(policy)
              ? { amount: DEFAULT_RETENTION_POLICY.amount, unit: DEFAULT_RETENTION_POLICY.unit }
              : {}) });
          }}
          disabled={loading || busy}
        >
          <option value="keep">Keep until I delete</option>
          <option value="after">Delete after a period</option>
        </select>
      </div>

      {policy.enabled && (
        <div className="saved-calculation-settings__period">
          <label htmlFor="calculation-retention-amount">Delete after</label>
          <input
            className="text-input"
            id="calculation-retention-amount"
            type="number"
            min={1}
            max={MAX_RETENTION_AMOUNT[policy.unit]}
            step={1}
            inputMode="numeric"
            value={policy.amount}
            onChange={(event) => updatePolicy({ amount: Number(event.target.value) })}
            disabled={loading || busy}
          />
          <select
            className="select"
            aria-label="Retention period unit"
            value={policy.unit}
            onChange={(event) => {
              const unit = event.target.value as RetentionPolicy["unit"];
              updatePolicy({ unit, amount: Math.min(policy.amount, MAX_RETENTION_AMOUNT[unit]) });
            }}
            disabled={loading || busy}
          >
            <option value="days">days</option>
            <option value="months">months</option>
            <option value="years">years</option>
          </select>
        </div>
      )}

      {policy.enabled ? (
        <p className="small saved-calculation-settings__timing">
          When the daily cleanup schedule is active, it removes calculations after they reach this age. Cleanup can happen up to one day later. Already expired calculations can be removed now after you confirm.
        </p>
      ) : (
        <p className="small saved-calculation-settings__timing">
          Saved calculations do not expire unless you turn on automatic deletion.
        </p>
      )}

      {policy.enabled && expiredCount > 0 && !confirmExpired && (
        <p className="saved-calculation-settings__notice" role="status">
          {countLabel(expiredCount, "saved calculation")} {expiredCount === 1 ? "is" : "are"} older than the selected period. Save the setting to confirm removal.
        </p>
      )}

      {confirmExpired && (
        <div className="saved-calculation-settings__confirm" role="alertdialog" aria-modal="false" aria-labelledby="retention-confirm-title">
          <h3 id="retention-confirm-title" ref={confirmationHeading} tabIndex={-1}>Remove already expired calculations now?</h3>
          <p>
            {countLabel(expiredCount, "saved calculation")} {expiredCount === 1 ? "has" : "have"} already passed this period. Saving the policy will remove {expiredCount === 1 ? "it" : "them"} now, together with the run history and linked exports.
          </p>
          <div className="saved-calculation-settings__actions">
            <button className="btn primary" type="button" onClick={() => savePolicy(confirmExpired, true)} disabled={busy}>
              {busy ? "Saving…" : "Save and remove expired calculations"}
            </button>
            <button className="btn" type="button" onClick={() => {
              setConfirmExpired(null);
              requestAnimationFrame(() => retentionTrigger.current?.focus());
            }} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="saved-calculation-settings__actions">
        {!confirmExpired && (
          <button
            className="btn primary"
            ref={retentionTrigger}
            type="button"
            onClick={() => savePolicy(policy)}
            disabled={loading || busy || !policyValid}
          >
            {busy ? "Saving…" : "Save retention setting"}
          </button>
        )}
        <button
          className="btn danger-outline"
          ref={deletionTrigger}
          type="button"
          onClick={() => { setConfirmExpired(null); setConfirmDelete(true); }}
          disabled={loading || busy || counts.calculationCount === 0}
        >
          Delete all saved calculations
        </button>
      </div>

      {confirmDelete && (
        <div className="saved-calculation-settings__confirm saved-calculation-settings__confirm--delete" role="alertdialog" aria-modal="false" aria-labelledby="delete-calculations-title">
          <h3 id="delete-calculations-title" ref={confirmationHeading} tabIndex={-1}>Delete every saved calculation?</h3>
          <p>
            This permanently deletes {deletionSummary(counts)}, including all saved inputs, run history, queued jobs, and linked export files.
          </p>
          <p className="small">This does not change your automatic deletion preference.</p>
          <div className="saved-calculation-settings__actions">
            <button className="btn danger" type="button" onClick={deleteAll} disabled={busy}>
              {busy ? "Deleting…" : `Permanently delete ${countLabel(counts.calculationCount, "calculation")}`}
            </button>
            <button className="btn" type="button" onClick={() => {
              setConfirmDelete(false);
              requestAnimationFrame(() => deletionTrigger.current?.focus());
            }} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <p className="saved-calculation-settings__error" role="alert">{error}</p>}
      {message && <p className="saved-calculation-settings__success" role="status">{message}</p>}
    </section>
  );
}
