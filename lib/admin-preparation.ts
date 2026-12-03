import "server-only";
import { ApiError } from "./server";
import { publicManifest } from "./public-manifest";
import { parseLiveResult } from "./evaluation";
import {
  preparationEngine,
  PreparationEngineError,
} from "./preparation-engine";
import type { Manifest } from "./types";
import { modelGuide } from "./model-guide";
import type { Pool } from "pg";

type Preparation = {
  manifest: Manifest | null;
  state: string;
  phase: string;
  revision: number;
  candidate_version: string;
  mapping: unknown;
  mapping_report: unknown;
  baseline_result: unknown;
  validations: unknown;
  scenarios: unknown;
  scenario_index: number;
  review_hash: string | null;
  error: string | null;
  lease_until: Date | null;
  runtime_path: string | null;
  export_path: string | null;
  approved_at: Date | null;
  approval_notes: string | null;
};
type Upload = { calculator_id: string; base_version: string; file_name: string; notes: string; created_at: Date; status: string; sha256: string };
type Calculator = { id: string; name: string; current_version: string | null };

export async function preparationRecord(db: Pool, id: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    throw new ApiError(404, "Workbook upload not found.");
  const [{ rows: [upload] }, { rows: [job] }] =
    await Promise.all([
      db.query<Upload>("select * from public.model_uploads where id = $1", [id]),
      db.query<Preparation>("select * from public.model_preparations where upload_id = $1", [id]),
    ]);
  if (!upload) throw new ApiError(404, "Workbook upload not found.");
  const { rows: [calculator] } = await db.query<Calculator>(
    "select id, name, current_version from public.calculators where id = $1", [upload.calculator_id],
  );
  if (!calculator) throw new ApiError(404, "Calculator not found.");
  return { upload, job, calculator };
}

export async function preparationView(db: Pool, id: string) {
  const { upload, job, calculator } = await preparationRecord(db, id);
  let baseline = null;
  if (job?.manifest && job.baseline_result) {
    try {
      baseline = parseLiveResult(job.baseline_result, job.manifest);
    } catch {
      /* Never expose malformed engine payloads. */
    }
  }
  return {
    id,
    fileName: upload.file_name,
    notes: upload.notes,
    uploadedAt: upload.created_at,
    sourceStatus: upload.status,
    calculatorId: calculator.id,
    calculatorName: calculator.name,
    baseVersion: upload.base_version,
    currentVersion: calculator.current_version,
    sourceSha256: upload.sha256,
    revision: job?.revision ?? 1,
    state: job?.state ?? "queued",
    phase: job?.phase ?? "analyze",
    candidateVersion: job?.candidate_version ?? null,
    mapping: job?.mapping ?? {},
    report: job?.mapping_report ?? {},
    manifest: job?.manifest ? publicManifest(job.manifest) : null,
    baseline,
    checks: job?.validations ?? {},
    scenarios: job?.scenarios ?? [],
    scenarioIndex: job?.scenario_index ?? 0,
    reviewHash: job?.review_hash ?? null,
    error: job?.error ?? null,
    leaseUntil: job?.lease_until ?? null,
    hasExport: !!job?.export_path,
    approvedAt: job?.approved_at ?? null,
    approvalNotes: job?.approval_notes ?? null,
  };
}

export function preparationConflict(error: { message?: string } | null) {
  const message = error?.message ?? "";
  if (message.includes("ACTIVE_MODEL_CHANGED"))
    throw new ApiError(
      409,
      "The live model changed after this upload. Upload the workbook again against the current version before approving it.",
    );
  if (message.includes("PREPARATION_BUSY"))
    throw new ApiError(
      409,
      "A preparation step is running. Wait for it to finish before editing the mapping.",
    );
  if (message.includes("PREPARATION_CONFLICT"))
    throw new ApiError(
      409,
      "This review changed in another window. Reload it before continuing.",
    );
  if (message.includes("ADMIN_REQUIRED"))
    throw new ApiError(403, "Administrator access is required.");
  throw new ApiError(
    409,
    "The candidate cannot be released. Finish its checks and review the current results first.",
  );
}

export async function processPreparation(db: Pool, id: string, actorId: string) {
  const { upload } = await preparationRecord(db, id);
  if (upload.status !== "review_required")
    throw new ApiError(409, "This upload has already been reviewed.");
  const { rows: [base] } = await db.query<{ manifest: Manifest }>(
    "select manifest from public.calculator_versions where calculator_id = $1 and version = $2",
    [upload.calculator_id, upload.base_version],
  );
  if (!base?.manifest)
    throw new ApiError(409, "The base model is unavailable.");
  // Retain display corrections already in use on the released site. New
  // candidate IDs must not resurrect the original generic workbook notes.
  const help: Record<string, unknown> = {};
  for (const kind of ["fields", "groups"] as const)
    for (const item of base.manifest[kind]) {
      const note = modelGuide(
        base.manifest.id,
        base.manifest.version,
        kind,
        item.id,
        item.help,
      );
      if (JSON.stringify(note ?? null) !== JSON.stringify(item.help ?? null))
        help[item.id] = note ?? null;
    }
  const token = crypto.randomUUID();
  let claim: unknown;
  try {
    const { rows } = await db.query<{ claim: unknown }>(
      "select public.claim_model_preparation($1, $2, $3, $4) as claim",
      [id, actorId, token, Object.keys(help).length ? { help } : {}],
    );
    claim = rows[0].claim;
  } catch {
    throw new ApiError(
      503,
      "Preparation could not start. Your upload is saved; please retry.",
    );
  }
  let retry = false;
  if (claim) {
    try {
      await preparationEngine(
        "prepare",
        { uploadId: id, actorId, leaseToken: token },
        {
          url: process.env.CALC_ENGINE_URL,
          secret: process.env.CALC_ENGINE_SECRET,
          development: process.env.NODE_ENV === "development",
        },
      );
    } catch (caught) {
      retry = caught instanceof PreparationEngineError && caught.retryable;
      // A late response may already have published the step. Fenced completion
      // can release only our still-current lease, never a completed/newer step.
      await db.query("select public.finish_model_preparation($1, $2, $3, $4, $5)", [
        id, actorId, token, retry ? "retry" : "failed", retry
          ? {}
          : {
              error:
                "The calculation service could not validate this candidate. Review the workbook formulas and input defaults, then retry preparation.",
            },
      ]);
    }
  }
  return { review: await preparationView(db, id), retry };
}

export async function reviewInputs(
  db: Pool,
  id: string,
  actorId: string,
  version: string,
  inputs: Record<string, unknown>,
) {
  const { job } = await preparationRecord(db, id);
  if (
    !job?.manifest ||
    job.candidate_version !== version ||
    !["ready", "approved", "failed"].includes(job.state) ||
    !job.runtime_path
  )
    throw new ApiError(
      409,
      "Finish preparation and reload the current candidate before calculating.",
    );
  const { validateInputs } = await import("./validation");
  const errors = validateInputs(inputs as any, job.manifest as Manifest, true);
  if (errors.length) throw new ApiError(422, errors.slice(0, 8).join(" "));
  try {
    const value = await preparationEngine(
      "review",
      { uploadId: id, actorId, version, inputs },
      {
        url: process.env.CALC_ENGINE_URL,
        secret: process.env.CALC_ENGINE_SECRET,
        development: process.env.NODE_ENV === "development",
      },
    );
    return parseLiveResult(value, job.manifest);
  } catch {
    throw new ApiError(
      503,
      "The trial calculation could not finish. The free engine may be starting or busy. Retry, or review the scenario inputs if the problem continues.",
    );
  }
}
