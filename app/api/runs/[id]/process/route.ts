import { actor, ApiError, failure, manifestFor, ok, owned } from "../../../_route";
import { engineEndpoint, EngineEvaluationError, evaluateSavedDraft } from "@/lib/evaluation";
import { savedRunsEnabled } from "@/lib/saved-runs";
import { transaction } from "@/lib/db";
import { putPrivateFile } from "@/lib/private-storage";

class StaleLease extends Error {}

// An explicit browser POST drives one immutable snapshot. No background process
// or scheduler is needed; a later request can reclaim an interrupted lease.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, db } = await actor(request);
    if (!savedRunsEnabled()) throw new ApiError(503, "Saved runs are temporarily unavailable.");
    const id = (await params).id;
    const run = await owned(db, "runs", id, user.id);
    if (!["queued", "running"].includes(run.status)) return ok({ run });
    const token = crypto.randomUUID();
    const { rows: [{ claimed }] } = await db.query<{ claimed: boolean }>(
      "select public.claim_requested_run($1, $2, $3) as claimed", [user.id, id, token],
    );
    if (!claimed) return ok({ run: await owned(db, "runs", id, user.id) }, 202);

    const finishSql = "select public.finish_requested_run($1, $2, $3, $4, $5, $6) as finished";
    let publishing = false;
    try {
      const { manifest, approved } = await manifestFor(run.calculator_id, run.calculator_version);
      if (!approved) throw new Error("MODEL_REVIEW_REQUIRED");
      const secret = process.env.CALC_ENGINE_SECRET;
      if (!secret) throw new Error("ENGINE_NOT_CONFIGURED");
      const { result, workbook } = await evaluateSavedDraft({
        manifest, inputs: run.inputs, requesterId: user.id, secret,
        endpoint: engineEndpoint(process.env.CALC_ENGINE_URL, process.env.NODE_ENV === "development", "export"),
        // Do not bind completion to a browser disconnect. If the runtime stops,
        // the durable lease still permits a later request to recover the run.
        signal: AbortSignal.timeout(90_000),
      });
      const path = `${user.id}/${id}/${token}.xlsx`;
      publishing = true;
      await transaction(async (client) => {
        const { rows: [{ finished }] } = await client.query<{ finished: boolean }>(
          finishSql, [user.id, id, token, "succeeded", path, result],
        );
        if (!finished) throw new StaleLease();
        await putPrivateFile({
          bucket: "calculation-exports", key: path, bytes: workbook, client,
          contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
      });
    } catch (error) {
      const retryable = publishing || (error instanceof Error && (
        error.message === "ENGINE_BUSY" ||
        ["AbortError", "TimeoutError"].includes(error.name) ||
        error instanceof EngineEvaluationError && error.code === "connection_failed"
      ));
      if (!(error instanceof StaleLease)) {
        // The database only releases this token's still-current lease, including if the publish reply was lost.
        await db.query(finishSql, [user.id, id, token, retryable ? "retry" : "failed", null, null]);
        console.error(JSON.stringify({ event: "saved_calculation_pending_or_failed", code: retryable ? "retry" : "calculation_failed" }));
      }
    }
    return ok({ run: await owned(db, "runs", id, user.id) });
  } catch (error) {
    return failure(error);
  }
}
