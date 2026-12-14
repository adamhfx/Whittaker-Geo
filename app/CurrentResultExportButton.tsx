"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import type { InputValues } from "@/lib/types";
import "./current-result-export.css";

type CurrentResultExportButtonProps = {
  calculatorId: string;
  calculatorVersion: string;
  inputs: InputValues;
  isStale: boolean;
};

export function CurrentResultExportButton({
  calculatorId,
  calculatorVersion,
  inputs,
  isStale,
}: CurrentResultExportButtonProps) {
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const statusId = useId();
  const controller = useRef<AbortController | null>(null);
  const latest = useRef({ signature: inputSignature(inputs), isStale });
  const signature = inputSignature(inputs);
  latest.current = { signature, isStale };

  useEffect(() => {
    controller.current?.abort();
    controller.current = null;
    setPreparing(false);
    setError("");
  }, [signature, isStale]);

  useEffect(() => () => controller.current?.abort(), []);

  async function download() {
    if (controller.current || isStale) return;

    const requestController = new AbortController();
    controller.current = requestController;
    setPreparing(true);
    setError("");

    try {
      const response = await fetch(
        `/api/calculators/${encodeURIComponent(calculatorId)}/export`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: calculatorVersion, inputs }),
          signal: requestController.signal,
        },
      );

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "The results spreadsheet could not be prepared. Please retry.",
        );
      }

      if (
        requestController.signal.aborted ||
        latest.current.signature !== signature ||
        latest.current.isStale
      ) return;

      const workbook = await response.blob();
      if (
        requestController.signal.aborted ||
        latest.current.signature !== signature ||
        latest.current.isStale
      ) return;

      const url = URL.createObjectURL(workbook);
      const link = document.createElement("a");
      link.href = url;
      link.download = "calculation-results.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (caught) {
      if (!requestController.signal.aborted) {
        setError(
          caught instanceof Error
            ? caught.message
            : "The results spreadsheet could not be prepared. Please retry.",
        );
      }
    } finally {
      if (controller.current === requestController) {
        controller.current = null;
        setPreparing(false);
      }
    }
  }

  return (
    <div className="current-result-export">
      <button
        type="button"
        className="btn current-result-export__button"
        onClick={() => void download()}
        disabled={preparing || isStale}
        aria-describedby={statusId}
      >
        {preparing ? (
          <LoaderCircle className="current-result-export__spinner" aria-hidden="true" />
        ) : (
          <Download size={15} aria-hidden="true" />
        )}
        {preparing ? "Preparing spreadsheet" : "Download outputs and dashboard"}
      </button>
      <p id={statusId} className="current-result-export__status" role="status" aria-live="polite">
        {preparing
          ? "Recreating the outputs and dashboard charts for these inputs. This may take up to 90 seconds."
          : isStale
            ? "Recalculate results before exporting the latest outputs and dashboard."
            : "Includes the output tables and dashboard charts."}
      </p>
      {error && <p className="current-result-export__error" role="alert">{error}</p>}
    </div>
  );
}

function inputSignature(inputs: InputValues): string {
  return JSON.stringify(
    Object.keys(inputs)
      .sort()
      .map((id) => [id, inputs[id]]),
  );
}
