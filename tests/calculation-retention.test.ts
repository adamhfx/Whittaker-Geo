import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  retentionCutoff,
  validRetentionPolicy,
} from "../lib/calculation-retention";

const ALICE = "00000000-0000-4000-8000-000000000001";
const BOB = "00000000-0000-4000-8000-000000000002";
const ALICE_OLD_CALC = "00000000-0000-4000-8000-000000000011";
const ALICE_RECENT_CALC = "00000000-0000-4000-8000-000000000012";
const BOB_OLD_CALC = "00000000-0000-4000-8000-000000000013";
const ALICE_OLD_RUN = "00000000-0000-4000-8000-000000000021";
const ALICE_BAD_PATH_RUN = "00000000-0000-4000-8000-000000000022";
const ALICE_RECENT_RUN = "00000000-0000-4000-8000-000000000023";
const BOB_RUN = "00000000-0000-4000-8000-000000000024";

async function retentionDb() {
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.app_users(id uuid primary key);
    create table public.calculations(
      id uuid primary key,
      user_id uuid not null references auth.app_users(id),
      calculator_id text not null default 'demo',
      calculator_version text not null default '1',
      name text not null default 'Saved',
      inputs jsonb not null default '{}',
      revision integer not null default 1,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique(id, user_id)
    );
    create function public.has_paid_access(p_user uuid) returns boolean
      language sql stable as $$ select true $$;
    create table public.runs(
      id uuid primary key,
      calculation_id uuid not null,
      user_id uuid not null,
      export_path text,
      status text not null default 'succeeded',
      foreign key(calculation_id, user_id) references public.calculations(id, user_id)
    );
    create function public.guard_run() returns trigger language plpgsql as $$
      begin
        if old.status = 'succeeded' then raise exception 'IMMUTABLE_COMPLETED_RUN'; end if;
        return new;
      end;
    $$;
    create trigger immutable_run before update on public.runs
      for each row execute function public.guard_run();
    create table public.jobs(
      id uuid primary key,
      run_id uuid not null unique references public.runs(id),
      state text not null default 'done'
    );
    create table public.private_files(
      bucket text not null,
      object_key text not null,
      primary key(bucket, object_key)
    );
  `);
  await db.exec(await readFile("database/migrations/010_saved_calculation_retention.sql", "utf8"));
  await db.query("insert into auth.app_users(id) values ($1), ($2)", [ALICE, BOB]);
  return db;
}

async function addCalculation(db: PGlite, id: string, owner: string, age: string) {
  await db.query(
    "insert into public.calculations(id, user_id, updated_at) values ($1, $2, now() - $3::interval)",
    [id, owner, age],
  );
}

async function addRun(
  db: PGlite,
  id: string,
  calculationId: string,
  owner: string,
  exportPath: string,
) {
  await db.query(
    "insert into public.runs(id, calculation_id, user_id, export_path) values ($1, $2, $3, $4)",
    [id, calculationId, owner, exportPath],
  );
  await db.query("insert into public.jobs(id, run_id) values ($1, $2)", [
    `10000000-0000-4000-8000-${id.slice(-12)}`,
    id,
  ]);
  await db.query(
    "insert into public.private_files(bucket, object_key) values ('calculation-exports', $1)",
    [exportPath],
  );
}

test("retention inputs require a positive amount in the supported calendar range", () => {
  assert.equal(validRetentionPolicy({ enabled: false, amount: 1, unit: "days" }), true);
  assert.equal(validRetentionPolicy({ enabled: true, amount: 0, unit: "days" }), false);
  assert.equal(validRetentionPolicy({ enabled: true, amount: 36_501, unit: "days" }), false);
  assert.equal(validRetentionPolicy({ enabled: true, amount: 1_201, unit: "months" }), false);
  assert.equal(validRetentionPolicy({ enabled: true, amount: 101, unit: "years" }), false);
  assert.equal(validRetentionPolicy({ enabled: true, amount: 2, unit: "weeks" }), false);
});

test("month and year cutoffs clamp to the last valid calendar day", () => {
  assert.equal(
    retentionCutoff(new Date("2025-03-31T12:34:56.000Z"), 1, "months").toISOString(),
    "2025-02-28T12:34:56.000Z",
  );
  assert.equal(
    retentionCutoff(new Date("2024-02-29T12:34:56.000Z"), 1, "years").toISOString(),
    "2023-02-28T12:34:56.000Z",
  );
});

test("disabled-by-default cleanup removes only expired owned data and safe linked exports", async () => {
  const db = await retentionDb();
  try {
    await addCalculation(db, ALICE_OLD_CALC, ALICE, "2 days");
    await addCalculation(db, ALICE_RECENT_CALC, ALICE, "12 hours");
    await addCalculation(db, BOB_OLD_CALC, BOB, "10 days");
    await addRun(
      db,
      ALICE_OLD_RUN,
      ALICE_OLD_CALC,
      ALICE,
      `${ALICE}/${ALICE_OLD_RUN}/legacy-export.xlsx`,
    );
    const unsafePath = `${ALICE}/00000000-0000-4000-8000-000000000099/unsafe.xlsx`;
    await addRun(db, ALICE_BAD_PATH_RUN, ALICE_OLD_CALC, ALICE, unsafePath);
    await addRun(
      db,
      ALICE_RECENT_RUN,
      ALICE_RECENT_CALC,
      ALICE,
      `${ALICE}/${ALICE_RECENT_RUN}/current.xlsx`,
    );
    await addRun(db, BOB_RUN, BOB_OLD_CALC, BOB, `${BOB}/${BOB_RUN}/bob.xlsx`);

    const defaultPolicy = await db.query(
      "select * from public.calculation_retention where user_id = $1",
      [ALICE],
    );
    assert.equal(defaultPolicy.rows.length, 0);
    const noOptIn = await db.query(
      "select * from public.cleanup_expired_calculations()",
    );
    assert.deepEqual(noOptIn.rows[0], {
      calculation_count: 0,
      run_count: 0,
      export_count: 0,
    });

    await db.query(
      "insert into public.calculation_retention(user_id, enabled, amount, unit) values ($1, true, 1, 'days')",
      [ALICE],
    );
    const result = await db.query(
      "select * from public.cleanup_expired_calculations()",
    );
    assert.deepEqual(result.rows[0], {
      calculation_count: 1,
      run_count: 2,
      export_count: 1,
    });

    assert.deepEqual(
      (
        await db.query<{ id: string }>("select id from public.calculations order by id")
      ).rows.map((row) => row.id),
      [ALICE_RECENT_CALC, BOB_OLD_CALC],
    );
    assert.deepEqual(
      (
        await db.query<{ id: string }>("select id from public.runs order by id")
      ).rows.map((row) => row.id),
      [ALICE_RECENT_RUN, BOB_RUN],
    );
    assert.deepEqual(
      (
        await db.query<{ run_id: string }>("select run_id from public.jobs order by run_id")
      ).rows.map((row) => row.run_id),
      [ALICE_RECENT_RUN, BOB_RUN],
    );
    assert.deepEqual(
      (
        await db.query<{ object_key: string }>("select object_key from public.private_files order by object_key")
      ).rows.map((row) => row.object_key),
      [
        `${ALICE}/${ALICE_RECENT_RUN}/current.xlsx`,
        unsafePath,
        `${BOB}/${BOB_RUN}/bob.xlsx`,
      ].sort(),
    );

    // Explicit deletion is also owner scoped and can delete immutable run rows.
    const deleted = await db.query(
      "select * from public.delete_saved_calculations($1)",
      [ALICE],
    );
    assert.deepEqual(deleted.rows[0], {
      calculation_count: 1,
      run_count: 1,
      export_count: 1,
    });
    assert.equal(
      (await db.query<{ count: number }>("select count(*)::int as count from public.calculations where user_id=$1", [BOB])).rows[0].count,
      1,
    );
    assert.equal(
      (await db.query<{ count: number }>("select count(*)::int as count from public.runs where user_id=$1", [BOB])).rows[0].count,
      1,
    );
    assert.equal(
      (await db.query<{ count: number }>("select count(*)::int as count from public.private_files where object_key=$1", [unsafePath])).rows[0].count,
      1,
    );
  } finally {
    await db.close();
  }
});

test("database policy constraints reject invalid periods and month cleanup uses a calendar month", async () => {
  const db = await retentionDb();
  try {
    await assert.rejects(
      db.query(
        "insert into public.calculation_retention(user_id, enabled, amount, unit) values ($1, true, 0, 'days')",
        [ALICE],
      ),
      /calculation_retention_amount_check/,
    );
    await assert.rejects(
      db.query(
        "insert into public.calculation_retention(user_id, enabled, amount, unit) values ($1, true, 101, 'years')",
        [ALICE],
      ),
      /calculation_retention_amount_check/,
    );

    const expired = "00000000-0000-4000-8000-000000000031";
    const current = "00000000-0000-4000-8000-000000000032";
    await db.query("insert into auth.app_users(id) values ($1)", [
      "00000000-0000-4000-8000-000000000003",
    ]);
    const user = "00000000-0000-4000-8000-000000000003";
    await addCalculation(db, expired, user, "1 month 1 second");
    await addCalculation(db, current, user, "1 month - 1 second");
    await db.query(
      "insert into public.calculation_retention(user_id, enabled, amount, unit) values ($1, true, 1, 'months')",
      [user],
    );
    const result = await db.query<{ calculation_count: number }>(
      "select * from public.cleanup_expired_calculations($1)",
      [user],
    );
    assert.equal(result.rows[0].calculation_count, 1);
    assert.deepEqual(
      (await db.query<{ id: string }>("select id from public.calculations where user_id=$1", [user])).rows,
      [{ id: current }],
    );
  } finally {
    await db.close();
  }
});
