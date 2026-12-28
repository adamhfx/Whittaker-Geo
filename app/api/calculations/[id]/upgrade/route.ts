import { ApiError, actor, body, dbError, failure, ok } from "../../../_route";
import { transaction } from "@/lib/db";
import type { Manifest } from "@/lib/types";
import {
  createModelUpgrade,
  DuplicateCalculationIdError,
  isModelUpgradeRequest,
  ModelUpgradeError,
  type OwnedCalculation,
  type ModelUpgradeRepository,
} from "@/lib/model-upgrade-service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user, db } = await actor(request);
    const sourceId = (await params).id;
    const rawBody = await body(request);
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        sourceId,
      ) ||
      !isModelUpgradeRequest(rawBody)
    )
      throw new Error("bad");

    const repository: ModelUpgradeRepository = {
      async findOwnedCalculation(id, userId) {
        const { rows } = await db.query<OwnedCalculation>(
          "select * from public.calculations where id = $1 and user_id = $2",
          [id, userId],
        );
        return rows[0] ?? null;
      },
      async loadModel(calculatorId, version) {
        const { rows: [model] } = await db.query<{
          manifest: Manifest; approved: boolean; current_version: string | null;
        }>(
          `select v.manifest, v.approved, c.current_version from public.calculator_versions v
           join public.calculators c on c.id = v.calculator_id where c.id = $1 and v.version = $2`,
          [calculatorId, version],
        );
        if (!model) return null;
        return {
          manifest: model.manifest,
          approved: model.approved,
          currentVersion: model.current_version,
        };
      },
      async saveCalculation(args) {
        try {
          return await transaction(async (client) => {
            await client.query(
              "select pg_advisory_xact_lock(hashtextextended($1::text, 0))",
              [args.userId],
            );
            const { rows: sourceRows } = await client.query<OwnedCalculation>(
              `select * from public.calculations
                where id = $1 and user_id = $2 for update`,
              [args.sourceId, args.userId],
            );
            const source = sourceRows[0];
            if (!source)
              throw new ModelUpgradeError(404, "Calculation not found.");
            if (source.revision !== args.sourceRevision)
              throw new ModelUpgradeError(
                409,
                "This project changed in another window. Reload it before updating.",
              );
            const { rows } = await client.query<OwnedCalculation>(
              "select * from public.save_calculation($1, $2, $3, $4, $5, $6)",
              [args.userId, args.id, args.calculatorId, args.version, args.name, args.inputs],
            );
            if (!rows[0]) throw new Error("Calculation copy was not returned.");
            return rows[0];
          });
        } catch (error) {
          if (error instanceof ModelUpgradeError) throw error;
          if ((error as { code?: string })?.code === "23505") throw new DuplicateCalculationIdError();
          dbError(error instanceof Error ? error.message : "");
        }
      },
    };

    const result = await createModelUpgrade(
      repository,
      user.id,
      sourceId,
      rawBody,
    );
    const migration = {
      copiedCount: result.migration.copiedCount,
      reviewFields: result.migration.reviewFields,
      defaultChanges: result.migration.defaultChanges,
      removedCount: result.migration.removedCount,
    };
    return ok(
      { calculation: result.calculation, migration },
      result.replayed ? 200 : 201,
    );
  } catch (error) {
    if (error instanceof ModelUpgradeError)
      return failure(new ApiError(error.status, error.message));
    return failure(error);
  }
}
