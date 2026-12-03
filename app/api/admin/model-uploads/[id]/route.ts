import { z } from "zod";
import { adminActor } from "@/lib/admin";
import { body, ApiError, failure, ok } from "../../../_route";
import { getPrivateFile, headPrivateFile } from "@/lib/private-storage";
import {
  preparationRecord,
  preparationView,
  preparationConflict,
  processPreparation,
  reviewInputs,
} from "@/lib/admin-preparation";

type Context = { params: Promise<{ id: string }> };
const revision = z.number().int().min(1).max(1_000_000);
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("process") }).strict(),
  z
    .object({
      action: z.literal("evaluate"),
      version: z.string().min(1).max(100),
      inputs: z
        .record(
          z.string(),
          z.union([z.string().max(200), z.number().finite(), z.null()]),
        )
        .refine((value) => Object.keys(value).length <= 500),
    })
    .strict(),
  z
    .object({
      action: z.literal("approve"),
      revision,
      reviewHash: z.string().regex(/^[0-9a-f]{32}$/),
      expectedBase: z.string().min(1).max(100),
      acknowledged: z.literal(true),
      notes: z.string().max(1000),
    })
    .strict(),
  z.object({ action: z.literal("export") }).strict(),
]);

export async function GET(request: Request, context: Context) {
  try {
    const { db } = await adminActor(request);
    const { id } = await context.params;
    if (new URL(request.url).searchParams.get("file") !== "1")
      return ok({ review: await preparationView(db, id) });
    const { job } = await preparationRecord(db, id);
    const path = reviewExportPath(job, id);
    const file = await getPrivateFile("calculation-exports", path);
    if (!file) throw new ApiError(503, "The review workbook is temporarily unavailable.");
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="model-review-results.xlsx"',
      },
    });
  } catch (error) {
    return failure(error);
  }
}

function reviewExportPath(job: { export_path: string | null; candidate_version: string } | undefined, id: string) {
  if (!job?.export_path?.startsWith(`model-reviews/${id}/${job.candidate_version}/`))
    throw new ApiError(409, "Finish export validation before downloading this workbook.");
  return job.export_path;
}

export async function PATCH(request: Request, context: Context) {
  try {
    const { db, user } = await adminActor(request);
    const { id } = await context.params;
    const value = z
      .object({ revision, mapping: z.record(z.string(), z.unknown()) })
      .strict()
      .safeParse(await body(request));
    if (!value.success)
      throw new ApiError(400, "Choose a valid mapping revision.");
    await preparationRecord(db, id);
    try {
      await db.query("select public.revise_model_preparation($1, $2, $3, $4)", [
        id, user.id, value.data.revision, value.data.mapping,
      ]);
    } catch (error) {
      preparationConflict(error instanceof Error ? error : null);
    }
    return ok({ review: await preparationView(db, id) });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const { db, user } = await adminActor(request);
    const { id } = await context.params;
    const parsed = action.safeParse(await body(request));
    if (!parsed.success)
      throw new ApiError(400, "Choose a valid model review action.");
    const value = parsed.data;
    if (value.action === "process")
      return ok(await processPreparation(db, id, user.id));
    if (value.action === "evaluate")
      return ok({
        result: await reviewInputs(
          db,
          id,
          user.id,
          value.version,
          value.inputs,
        ),
      });
    const { job } = await preparationRecord(db, id);
    if (value.action === "export") {
      if (!(await headPrivateFile("calculation-exports", reviewExportPath(job, id))))
        throw new ApiError(
          503,
          "The review workbook is temporarily unavailable.",
        );
      return ok({ url: `/api/admin/model-uploads/${id}?file=1` });
    }
    try {
      await db.query("select public.approve_model_preparation($1, $2, $3, $4, $5, $6, $7)", [
        id, user.id, value.revision, value.reviewHash, value.expectedBase, value.acknowledged, value.notes,
      ]);
    } catch (error) {
      preparationConflict(error instanceof Error ? error : null);
    }
    return ok({ review: await preparationView(db, id) });
  } catch (error) {
    return failure(error);
  }
}
