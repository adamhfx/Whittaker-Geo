import { transaction } from "@/lib/db";
import {
  DEFAULT_RETENTION_POLICY,
  validRetentionPolicy,
  type RetentionPolicy,
} from "@/lib/calculation-retention";
import { actor, body, failure, ok, ApiError } from "../../_route";

type Counts = {
  calculation_count: number;
  expired_count: number;
};

async function countForPolicy(
  db: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  userId: string,
  policy: RetentionPolicy,
) {
  const { rows } = await db.query(
    `select count(*)::int as calculation_count,
            count(*) filter (
              where $2::boolean
                and c.updated_at <= now() - make_interval(
                  years => case when $4::text = 'years' then $3::int else 0 end,
                  months => case when $4::text = 'months' then $3::int else 0 end,
                  days => case when $4::text = 'days' then $3::int else 0 end
                )
            )::int as expired_count
       from public.calculations c
      where c.user_id = $1`,
    [userId, policy.enabled, policy.amount, policy.unit],
  );
  return rows[0] as Counts | undefined;
}

function responsePolicy(policy: RetentionPolicy) {
  return { enabled: policy.enabled, amount: policy.amount, unit: policy.unit };
}

export async function GET(request: Request) {
  try {
    const { user, db } = await actor(request);
    const { rows } = await db.query<RetentionPolicy>(
      `select enabled, amount, unit
         from public.calculation_retention
        where user_id = $1`,
      [user.id],
    );
    const policy = rows[0] ?? DEFAULT_RETENTION_POLICY;
    const counts = await countForPolicy(db, user.id, policy);
    return ok({
      ...responsePolicy(policy),
      calculationCount: counts?.calculation_count ?? 0,
      expiredCount: counts?.expired_count ?? 0,
    });
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: Request) {
  try {
    const { user } = await actor(request);
    const input = await body(request);
    const confirmValue =
      input && typeof input === "object"
        ? (input as { confirmExpired?: unknown }).confirmExpired
        : undefined;
    if (!validRetentionPolicy(input))
      throw new ApiError(400, "Choose a positive period in days, months, or years.");
    if (confirmValue !== undefined && typeof confirmValue !== "boolean")
      throw new ApiError(400, "Invalid confirmation value.");

    const policy = input as RetentionPolicy;
    const confirmExpired = confirmValue === true;
    const result = await transaction(async (client) => {
      // Keep the policy-row then account-lock order used by the cleanup worker.
      await client.query(
        "select user_id from public.calculation_retention where user_id = $1 for update",
        [user.id],
      );
      await client.query(
        "select pg_advisory_xact_lock(hashtextextended($1::text, 0))",
        [user.id],
      );

      const counts = policy.enabled
        ? await countForPolicy(client, user.id, policy)
        : undefined;
      const expiredCount = counts?.expired_count ?? 0;
      if (expiredCount > 0 && !confirmExpired)
        return { confirmationRequired: true as const, expiredCount };

      await client.query(
        `insert into public.calculation_retention(user_id, enabled, amount, unit, updated_at)
         values ($1, $2, $3, $4, now())
         on conflict (user_id) do update
           set enabled = excluded.enabled,
               amount = excluded.amount,
               unit = excluded.unit,
               updated_at = excluded.updated_at`,
        [user.id, policy.enabled, policy.amount, policy.unit],
      );

      const { rows: removedRows } = policy.enabled
        ? await client.query(
            "select * from public.cleanup_expired_calculations($1)",
            [user.id],
          )
        : { rows: [{ calculation_count: 0, run_count: 0, export_count: 0 }] };
      const removed = removedRows[0] ?? {
        calculation_count: 0,
        run_count: 0,
        export_count: 0,
      };
      return {
        confirmationRequired: false as const,
        policy,
        deleted: {
          calculationCount: removed.calculation_count as number,
          runCount: removed.run_count as number,
          exportCount: removed.export_count as number,
        },
      };
    });

    if (result.confirmationRequired)
      return ok(
        {
          error: "Confirm removal of calculations that are already past this period.",
          expiredCount: result.expiredCount,
        },
        409,
      );
    return ok({ policy: responsePolicy(result.policy), deleted: result.deleted });
  } catch (error) {
    return failure(error);
  }
}
