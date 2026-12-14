import { actor, ApiError, body, failure, manifestFor } from "../../../_route";
import { engineEndpoint, EngineEvaluationError, evaluateSavedDraft } from "@/lib/evaluation";
import { validateInputs } from "@/lib/validation";
import type { InputValues } from "@/lib/types";

const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user, db } = await actor(request);
    const payload = await body(request);
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      typeof payload.version !== "string" ||
      payload.version.length > 100 ||
      !payload.inputs ||
      typeof payload.inputs !== "object" ||
      Array.isArray(payload.inputs)
    ) {
      throw new ApiError(400, "Invalid spreadsheet export request.");
    }

    const { manifest, approved } = await manifestFor(
      (await params).id,
      payload.version,
    );
    if (!approved)
      throw new ApiError(409, "This model is awaiting numerical approval.");

    const { rows: [access] } = await db.query<{ allowed: boolean }>(
      "select public.has_paid_access($1) as allowed", [user.id],
    );
    if (!access?.allowed)
      throw new ApiError(402, "Calculation access is required for exports.");

    const inputs = payload.inputs as InputValues;
    const errors = validateInputs(inputs, manifest, true);
    if (errors.length)
      throw new ApiError(400, errors.slice(0, 4).join(" "));

    const secret = process.env.CALC_ENGINE_SECRET;
    if (!secret)
      throw new ApiError(503, "The spreadsheet export service is not connected yet.");

    let endpoint: string;
    try {
      endpoint = engineEndpoint(
        process.env.CALC_ENGINE_URL,
        process.env.NODE_ENV === "development",
        "export",
      );
    } catch {
      throw new ApiError(503, "The spreadsheet export service is not connected yet.");
    }

    const timeoutSignal = AbortSignal.timeout(90_000);
    try {
      const { workbook } = await evaluateSavedDraft({
        manifest,
        inputs,
        requesterId: user.id,
        secret,
        endpoint,
        signal: AbortSignal.any([request.signal, timeoutSignal]),
      });

      if (!request.signal.aborted && timeoutSignal.aborted)
        throw new ApiError(503, "The spreadsheet is taking longer than expected. Please retry.");

      const workbookBuffer = workbook.buffer.slice(
        workbook.byteOffset,
        workbook.byteOffset + workbook.byteLength,
      ) as ArrayBuffer;
      return new Response(workbookBuffer, {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Disposition": 'attachment; filename="calculation-results.xlsx"',
          "Content-Length": String(workbook.byteLength),
          "Content-Type": XLSX_CONTENT_TYPE,
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (!request.signal.aborted && timeoutSignal.aborted)
        throw new ApiError(503, "The spreadsheet is taking longer than expected. Please retry.");
      if (error instanceof Error && error.message === "ENGINE_BUSY")
        throw new ApiError(503, "The calculation service is busy. Please retry the export.");
      if (error instanceof EngineEvaluationError && error.code === "model_result_invalid")
        throw new ApiError(422, "The model returned an undefined result for these inputs.");
      throw new ApiError(503, "The results spreadsheet could not be prepared. Please retry.");
    }
  } catch (error) {
    return failure(error);
  }
}
