import { transaction } from "@/lib/db";
import { actor, body, failure, ok, ApiError } from "../../_route";

export async function GET(request: Request) {
  try {
    const { user, db } = await actor(request);
    const { rows } = await db.query<{
      calculation_count: number;
      run_count: number;
      export_count: number;
    }>(
      `select count(distinct c.id)::int as calculation_count,
              count(distinct r.id)::int as run_count,
              count(distinct f.object_key)::int as export_count
         from public.calculations c
         left join public.runs r
           on r.calculation_id = c.id and r.user_id = c.user_id
         left join public.private_files f
           on f.bucket = 'calculation-exports'
          and f.object_key = r.export_path
          and r.export_path ~ ('^' || c.user_id::text || '/' || r.id::text ||
            '/[A-Za-z0-9][A-Za-z0-9._-]{0,199}[.]xlsx$')
        where c.user_id = $1`,
      [user.id],
    );
    const counts = rows[0] ?? { calculation_count: 0, run_count: 0, export_count: 0 };
    return ok({
      calculationCount: counts.calculation_count,
      runCount: counts.run_count,
      exportCount: counts.export_count,
    });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const { user } = await actor(request);
    const input = await body(request);
    if (input?.confirm !== true)
      throw new ApiError(400, "Confirm deletion of all saved calculations.");
    const { rows } = await transaction((client) =>
      client.query<{
        calculation_count: number;
        run_count: number;
        export_count: number;
      }>("select * from public.delete_saved_calculations($1)", [user.id]),
    );
    const deleted = rows[0] ?? { calculation_count: 0, run_count: 0, export_count: 0 };
    return ok({
      calculationCount: deleted.calculation_count,
      runCount: deleted.run_count,
      exportCount: deleted.export_count,
    });
  } catch (error) {
    return failure(error);
  }
}
