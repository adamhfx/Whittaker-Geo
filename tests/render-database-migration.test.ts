import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const admin = "00000000-0000-4000-8000-000000000001";
const duplicateEmailUser = "00000000-0000-4000-8000-000000000002";
const identityId = "10000000-0000-4000-8000-000000000001";
const calculationId = "20000000-0000-4000-8000-000000000001";
const runId = "30000000-0000-4000-8000-000000000001";
const requestKey = "40000000-0000-4000-8000-000000000001";
const uploadId = "50000000-0000-4000-8000-000000000001";
const sourceSha = "a".repeat(64);
const runtimeSha = "b".repeat(64);

test("Render target migrations retain auth, saved work, billing and preparation metadata", async () => {
  const db = new PGlite();
  try {
    const migrations = (await readdir(new URL("../database/migrations/", import.meta.url)))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    assert.ok(migrations.includes("005_requested_runs.sql"));
    assert.ok(migrations.includes("006_model_preparation.sql"));
    for (const name of migrations) {
      await db.exec(await readFile(new URL(`../database/migrations/${name}`, import.meta.url), "utf8"));
    }

    await db.query(
      `insert into auth.app_users
        (id,email,email_normalized,email_verified_at,name,avatar_url,created_at,updated_at,
         last_sign_in_at,deleted_at,is_anonymous,raw_user_meta_data,raw_app_meta_data)
       values
        ($1,'Owner@Example.test','owner@example.test',now(),'Owner','https://img.test/o.png',now(),now(),now(),
         null,false,'{"full_name":"Owner"}','{"provider":"google"}'),
        ($2,'owner@example.test','owner@example.test',now(),'Legacy Owner',null,now(),null,null,
         now(),true,'{"legacy":true}','{}')`,
      [admin, duplicateEmailUser],
    );
    await db.query(
      `insert into auth.auth_identities
        (id,provider,subject,user_id,email,email_verified,identity_data,created_at,updated_at)
       values ($1,'google','google-sub-123',$2,'owner@example.test',true,
         '{"sub":"google-sub-123","email":"owner@example.test","email_verified":true}',now(),now())`,
      [identityId, admin],
    );
    await db.query("insert into public.app_administrators(user_id) values($1)", [admin]);

    await db.exec(`insert into public.calculators(id,name,description,current_version,created_at)
      values ('demo','Demo','Current model','v2',now());
      insert into public.calculator_versions(calculator_id,version,manifest,template_path,template_sha256,approved,approved_at,created_at)
      values ('demo','v1','{"version":1}','templates/v1.xlsx','${sourceSha}',true,now(),now()),
        ('demo','v2','{"version":2}','templates/v2.xlsx','${runtimeSha}',true,now(),now());`);
    await db.query(
      `insert into public.subscriptions
        (user_id,stripe_customer_id,stripe_subscription_id,status,paid_until,cancel_at_period_end,interval,updated_at,event_created)
       values ($1,'cus_preserved','sub_preserved','active',now()+interval '30 days',false,'month',now(),987654321)`,
      [admin],
    );
    await db.query(
      `insert into public.calculations
        (id,user_id,calculator_id,calculator_version,name,inputs,revision,created_at,updated_at)
       values ($1,$2,'demo','v1','Original saved version','{"gasPrice":1.25,"note":"preserved"}',4,now(),now())`,
      [calculationId, admin],
    );
    await db.query(
      `insert into public.runs
        (id,calculation_id,user_id,calculator_id,calculator_version,inputs,calculation_revision,idempotency_key,
         status,result,export_path,created_at,finished_at)
       values ($1,$2,$3,'demo','v1','{"gasPrice":1.1}',3,$4,'succeeded',
         '{"summary":{"npv":123.5}}',$5,now(),now())`,
      [runId, calculationId, admin, requestKey, `${admin}/${runId}/export.xlsx`],
    );
    await db.query(
      `insert into public.jobs(run_id,state,attempts,worker_id,available_at,created_at)
       values ($1,'done',2,null,now(),now())`,
      [runId],
    );
    await db.query(
      "insert into public.billing_events(id,event_created,processed_at) values('evt_preserved_123',987654321,now())",
    );
    await db.query(
      `insert into public.checkout_requests(user_id,request_key,interval,url,expires_at,lease_until,created_at)
       values ($1,$2,'year',null,now()-interval '3 days',now()-interval '3 days',now()-interval '4 days')`,
      [admin, requestKey],
    );
    await db.query(
      `insert into public.model_uploads
        (id,calculator_id,version,base_version,storage_path,sha256,file_name,notes,status,validation,uploaded_by,created_at)
       values ($1,'demo','candidate','v1','uploads/source.xlsx',$2,'source.xlsx','review context',
         'review_required','{"checks":{"opened":true}}',$3,now())`,
      [uploadId, sourceSha, admin],
    );
    await db.query(
      `insert into public.model_preparations
        (upload_id,revision,state,phase,candidate_version,mapping,mapping_report,manifest,runtime_path,runtime_sha256,
         baseline_result,scenarios,scenario_index,validations,export_path,review_hash,approved_by,approved_at,approval_notes,updated_at)
       values ($1,2,'ready','complete','candidate-r2','{"A1":"price"}','{"mapped":1}',
         '{"id":"demo","version":"candidate-r2"}','demo/candidate-r2.xlsx',$2,
         '{"summary":{"npv":123}}','[{"name":"Upside"}]',1,
         '{"baseline":{"passed":true},"export":{"passed":true}}','review.xlsx','review-hash',$3,null,null,now())`,
      [uploadId, runtimeSha, admin],
    );

    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from auth.app_users")).rows[0].n, 2);
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from auth.app_users where email_normalized='owner@example.test'")).rows[0].n, 2);
    assert.equal((await db.query<{ id: string }>("select id from auth.app_users where id=$1", [admin])).rows[0].id, admin);
    const blockedLegacy = (await db.query<{ deleted_at: Date | null; is_anonymous: boolean }>(
      "select deleted_at,is_anonymous from auth.app_users where id=$1",
      [duplicateEmailUser],
    )).rows[0];
    assert.ok(blockedLegacy.deleted_at instanceof Date);
    assert.equal(blockedLegacy.is_anonymous, true);
    const identity = (await db.query<{ id: string; subject: string; email_verified: boolean; identity_data: unknown }>(
      "select id,subject,email_verified,identity_data from auth.auth_identities where user_id=$1",
      [admin],
    )).rows[0];
    assert.equal(identity.id, identityId);
    assert.equal(identity.subject, "google-sub-123");
    assert.equal(identity.email_verified, true);
    assert.deepEqual(identity.identity_data, { sub: "google-sub-123", email: "owner@example.test", email_verified: true });

    const calculation = (await db.query<{ id: string; calculator_version: string; revision: number; inputs: unknown }>(
      "select id,calculator_version,revision,inputs from public.calculations where id=$1",
      [calculationId],
    )).rows[0];
    assert.deepEqual(calculation, {
      id: calculationId,
      calculator_version: "v1",
      revision: 4,
      inputs: { gasPrice: 1.25, note: "preserved" },
    });
    const savedRun = (await db.query<{ id: string; user_id: string; calculator_version: string; status: string; result: unknown }>(
      "select id,user_id,calculator_version,status,result from public.runs where id=$1",
      [runId],
    )).rows[0];
    assert.deepEqual(savedRun, {
      id: runId,
      user_id: admin,
      calculator_version: "v1",
      status: "succeeded",
      result: { summary: { npv: 123.5 } },
    });
    assert.equal((await db.query<{ id: string }>("select id from public.billing_events where id='evt_preserved_123'")).rows[0].id, "evt_preserved_123");
    const checkout = (await db.query<{ request_key: string; interval: string; lease_until: Date }>(
      "select request_key,interval,lease_until from public.checkout_requests where user_id=$1",
      [admin],
    )).rows[0];
    assert.equal(checkout.request_key, requestKey);
    assert.equal(checkout.interval, "year");
    assert.ok(checkout.lease_until instanceof Date);
    assert.equal((await db.query<{ n: number }>("select count(*)::int as n from public.model_preparations where upload_id=$1", [uploadId])).rows[0].n, 1);
    assert.equal((await db.query<{ candidate_version: string }>("select candidate_version from public.model_preparations where upload_id=$1", [uploadId])).rows[0].candidate_version, "candidate-r2");

    await assert.rejects(
      db.query(
        `insert into public.runs(id,calculation_id,user_id,calculator_id,calculator_version,inputs,calculation_revision,idempotency_key)
         values ('30000000-0000-4000-8000-000000000099',$1,$2,'demo','v1','{}',1,'40000000-0000-4000-8000-000000000099')`,
        [calculationId, duplicateEmailUser],
      ),
      /foreign key/i,
    );
  } finally {
    await db.close();
  }
});

test("calculation test access requires a verified invited email and is revocable", async () => {
  const db = new PGlite();
  try {
    for (const name of ["001_render_auth.sql", "002_render_core.sql", "003_render_functions.sql", "007_calculation_test_access.sql", "009_administrator_calculation_access.sql"]) {
      await db.exec(await readFile(new URL(`../database/migrations/${name}`, import.meta.url), "utf8"));
    }
    await db.query(
      `insert into auth.app_users (id, email, email_normalized, email_verified_at)
       values ($1,'tester@example.test','tester@example.test',null),
              ($2,'other@example.test','other@example.test',now())`,
      [admin, duplicateEmailUser],
    );
    await db.exec("insert into public.calculation_test_access values ('tester@example.test')");
    const canWrite = async (id: string) => (await db.query<{ allowed: boolean }>(
      "select public.has_paid_access($1) as allowed", [id],
    )).rows[0].allowed;

    assert.equal(await canWrite(admin), false);
    await db.query("update auth.app_users set email_verified_at=now() where id=$1", [admin]);
    assert.equal(await canWrite(admin), true);
    assert.equal(await canWrite(duplicateEmailUser), false);
    await db.exec("delete from public.calculation_test_access where email_normalized='tester@example.test'");
    assert.equal(await canWrite(admin), false);

    await db.query("insert into public.subscriptions(user_id,status,paid_until) values($1,'active',now()+interval '1 day')", [admin]);
    assert.equal(await canWrite(admin), true);
    await db.query("update public.subscriptions set paid_until=now()-interval '1 day' where user_id=$1", [admin]);
    await db.query("insert into public.app_administrators(user_id) values($1),($2)", [admin, duplicateEmailUser]);
    assert.equal(await canWrite(admin), false);

    await db.query("update public.app_administrators set calculation_access=true where user_id=$1", [admin]);
    assert.equal(await canWrite(admin), true);
    assert.equal(await canWrite(duplicateEmailUser), false);
    await db.query("update auth.app_users set email_verified_at=null where id=$1", [admin]);
    assert.equal(await canWrite(admin), false);
  } finally {
    await db.close();
  }
});

test("verified sign-in claims only the invited administrator account once", async () => {
  const db = new PGlite();
  try {
    for (const name of ["001_render_auth.sql", "002_render_core.sql", "008_administrator_invitations.sql"]) {
      await db.exec(await readFile(new URL(`../database/migrations/${name}`, import.meta.url), "utf8"));
    }
    await db.exec(`insert into public.app_administrator_invitations
      values ('verified@example.test'), ('unverified@example.test')`);
    await db.query(
      `insert into auth.app_users(id,email,email_normalized,email_verified_at)
       values ($1,'verified@example.test','verified@example.test',now()),
              ($2,'unverified@example.test','unverified@example.test',null),
              (gen_random_uuid(),'other@example.test','other@example.test',now())`,
      [admin, duplicateEmailUser],
    );
    const administrators = () => db.query<{ user_id: string }>(
      "select user_id from public.app_administrators order by user_id",
    ).then(result => result.rows.map(row => row.user_id));

    assert.deepEqual(await administrators(), [admin]);
    await db.query("update auth.app_users set email_verified_at=now() where id=$1", [duplicateEmailUser]);
    assert.deepEqual(await administrators(), [admin, duplicateEmailUser]);
    assert.equal((await db.query("select 1 from public.app_administrator_invitations")).rows.length, 0);

    await db.query("delete from public.app_administrators where user_id=$1", [admin]);
    await db.query("update auth.app_users set email_verified_at=now() where id=$1", [admin]);
    assert.deepEqual(await administrators(), [duplicateEmailUser]);
  } finally {
    await db.close();
  }
});
