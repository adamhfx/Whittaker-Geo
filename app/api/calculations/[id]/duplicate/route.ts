import crypto from "node:crypto";
import { transaction } from "@/lib/db";
import type { Calculation } from "@/lib/types";
import { actor, ApiError, dbError, failure, ok } from "../../../_route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await actor(request);
    const sourceId = (await params).id;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sourceId))
      throw new ApiError(404, "Not found.");
    const calculation = await transaction(async (client) => {
      await client.query(
        "select pg_advisory_xact_lock(hashtextextended($1::text, 0))",
        [user.id],
      );
      const { rows } = await client.query<Calculation & { user_id: string }>(
        "select * from public.calculations where id = $1 and user_id = $2 for update",
        [sourceId, user.id],
      );
      const source = rows[0];
      if (!source) throw new ApiError(404, "Not found.");
      try {
        const { rows: copies } = await client.query<Calculation>(
          "select * from public.save_calculation($1, $2, $3, $4, $5, $6)",
          [
            user.id,
            crypto.randomUUID(),
            source.calculator_id,
            source.calculator_version,
            `${source.name} copy`.slice(0, 120),
            source.inputs,
          ],
        );
        if (!copies[0]) throw new Error("Calculation copy was not returned.");
        return copies[0];
      } catch (error) {
        dbError(error instanceof Error ? error.message : "");
      }
    });
    return ok({ calculation }, 201);
  } catch (e) {
    return failure(e);
  }
}
