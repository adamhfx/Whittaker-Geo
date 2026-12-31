import pg from "pg";

const { Client } = pg;
const connectionString =
  process.env.RETENTION_DATABASE_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  console.error("RETENTION_DATABASE_URL or DATABASE_URL is required.");
  process.exit(1);
}

const client = new Client({ connectionString });

try {
  await client.connect();
  const { rows: policies } = await client.query<{ user_id: string }>(
    "select user_id from public.calculation_retention where enabled order by user_id",
  );
  let calculationCount = 0;
  let runCount = 0;
  let exportCount = 0;
  let failedAccounts = 0;

  for (const policy of policies) {
    try {
      await client.query("begin");
      const { rows } = await client.query<{
        calculation_count: number;
        run_count: number;
        export_count: number;
      }>("select * from public.cleanup_expired_calculations($1)", [policy.user_id]);
      await client.query("commit");
      calculationCount += rows[0]?.calculation_count ?? 0;
      runCount += rows[0]?.run_count ?? 0;
      exportCount += rows[0]?.export_count ?? 0;
    } catch {
      await client.query("rollback").catch(() => undefined);
      failedAccounts += 1;
    }
  }

  console.log(
    JSON.stringify({
      event: "saved_calculation_retention_complete",
      accountsChecked: policies.length,
      calculationCount,
      runCount,
      exportCount,
      failedAccounts,
    }),
  );
  if (failedAccounts > 0) process.exitCode = 1;
} catch {
  console.error(JSON.stringify({ event: "saved_calculation_retention_unavailable" }));
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
