import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";

const base = new URL(process.env.TEST_APP_URL || "http://127.0.0.1:3048");
const connection = new URL(process.env.TEST_DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:55447/postgres");
for (const url of [base, connection]) {
  if (!["localhost", "127.0.0.1"].includes(url.hostname))
    throw new Error("Integration tests must use a disposable local app and database.");
}

const db = new pg.Pool({ connectionString: connection.toString() });
const checksum = (value) => createHash("sha256").update(value).digest("hex");

async function signIn(id) {
  const email = `migrated-${id}@example.test`;
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `insert into auth.app_users (id, email, email_normalized, email_verified_at, created_at)
     values ($1, $2, $2, now(), now())`,
    [id, email],
  );
  await db.query(
    `insert into auth.auth_email_tokens (token_hash, email, email_normalized, return_to, expires_at)
     values ($1, $2, $2, '/calculations', now() + interval '15 minutes')`,
    [checksum(token), email],
  );
  const preview = await request("/auth/email/verify");
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("set-cookie")?.includes("geoflow-session=") ?? false, false);
  assert.match(await preview.text(), /<form[^>]+action="\/auth\/email\/verify"/);
  const verify = () => request("/auth/email/verify", {
    method: "POST",
    body: new URLSearchParams({ token }),
  });
  const accepted = await verify();
  assert.match(accepted.headers.get("location") ?? "", /\/calculations$/);
  const cookie = accepted.headers.getSetCookie().find((v) => v.startsWith("geoflow-session="))?.split(";")[0];
  assert.ok(cookie, "a valid email challenge must set a new session");
  const replay = await verify();
  assert.match(replay.headers.get("location") ?? "", /error=bad_link/);
  return cookie;
}

function request(path, init = {}, cookie) {
  const headers = new Headers(init.headers);
  if (init.method && init.method !== "GET") headers.set("Origin", base.origin);
  if (cookie) headers.set("Cookie", cookie);
  return fetch(new URL(path, base), { ...init, headers, redirect: "manual" });
}

try {
  if (process.env.GOOGLE_CLIENT_ID) {
    const google = await request("/auth/google?next=%2Fcalculations");
    const redirect = new URL(google.headers.get("location"));
    assert.equal(redirect.origin, "https://accounts.google.com");
    assert.equal(redirect.searchParams.get("redirect_uri"), new URL("/auth/google/callback", base).href);
    assert.equal(redirect.searchParams.get("code_challenge_method"), "S256");
    const oauthCookie = google.headers.getSetCookie().find((v) => v.startsWith("geoflow-oauth-state="))?.split(";")[0];
    assert.ok(oauthCookie);
    const badState = await request("/auth/google/callback?code=fixture&state=wrong", {}, oauthCookie);
    assert.match(badState.headers.get("location") ?? "", /error=oauth_state/);
  }
  const owner = randomUUID();
  const visitor = randomUUID();
  const calculate = randomUUID();
  const run = randomUUID();
  const catalog = `migration-test-${randomUUID()}`;
  const path = `${owner}/${run}/existing.xlsx`;
  const bytes = Buffer.from("synthetic non-proprietary export for ownership tests");
  const ownerCookie = await signIn(owner);
  const visitorCookie = await signIn(visitor);
  await db.query("insert into public.calculators (id, name, description, current_version) values ($1, 'Imported model', '', 'v1')", [catalog]);
  await db.query(
    `insert into public.calculator_versions
       (calculator_id, version, manifest, template_path, template_sha256, approved, approved_at)
     values ($1, 'v1', $2, 'test.xlsx', $3, true, now())`,
    [catalog, { fields: [{ id: "price", label: "Price", type: "number", required: true }] }, checksum(bytes)],
  );
  await db.query(
    `insert into public.calculations (id, user_id, calculator_id, calculator_version, name, inputs, revision)
     values ($1, $2, $3, 'v1', 'Existing calculation', '{"price":34}', 7)`,
    [calculate, owner, catalog],
  );
  await db.query(
    `insert into public.runs
       (id, calculation_id, user_id, calculator_id, calculator_version, inputs,
        calculation_revision, idempotency_key, status, result, export_path)
     values ($1, $2, $3, $4, 'v1', '{"price":34}', 7, $5, 'succeeded', '{"retained":true}', $6)`,
    [run, calculate, owner, catalog, randomUUID(), path],
  );
  await db.query(
    `insert into public.private_files (bucket, object_key, body, content_type, size_bytes, sha256)
     values ('calculation-exports', $1, $2, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', $3, $4)`,
    [path, bytes, bytes.length, checksum(bytes)],
  );

  const boot = await request("/api/bootstrap", {}, ownerCookie);
  assert.equal(boot.status, 200);
  const workspace = await boot.json();
  assert.equal(workspace.user.id, owner);
  assert.deepEqual(workspace.calculations.map((record) => record.id), [calculate]);
  const project = await request(`/api/calculations/${calculate}`, {}, ownerCookie);
  assert.equal(project.status, 200);
  const history = await project.json();
  assert.equal(history.calculation.revision, 7);
  assert.equal(history.runs[0].id, run);
  assert.deepEqual(history.runs[0].inputs, { price: 34 });
  assert.deepEqual(history.runs[0].result, { retained: true });
  const exportRequest = (cookie, inputs) => request(`/api/calculators/${catalog}/export`, {
    method: "POST",
    body: JSON.stringify({ version: "v1", inputs }),
  }, cookie);
  assert.equal((await exportRequest(undefined, { price: 34 })).status, 401);
  assert.equal((await exportRequest(visitorCookie, { price: 34 })).status, 402);
  await db.query("insert into public.app_administrators (user_id, calculation_access) values ($1, true)", [owner]);
  const invalidExport = await exportRequest(ownerCookie, { price: "invalid" });
  assert.equal(invalidExport.status, 400);
  assert.equal((await invalidExport.json()).error, "Price must be a number.");
  const download = `/api/runs/${run}/download`;
  const link = await request(download, {}, ownerCookie);
  assert.equal(link.status, 200);
  const { url } = await link.json();
  assert.ok(url.startsWith("/api/"));
  const file = await request(url, {}, ownerCookie);
  assert.equal(file.status, 200);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  assert.equal((await request(url, {}, visitorCookie)).status, 404);
  assert.equal((await request(`/api/calculations/${calculate}`, {}, visitorCookie)).status, 404);
  assert.equal((await request(url)).status, 401);
  assert.equal((await request("/api/auth/signout", { method: "POST" }, ownerCookie)).status, 200);
  assert.equal((await request("/api/bootstrap", {}, ownerCookie)).status, 401);
  console.log("Email sign-in, token replay, session revocation, saved ownership, run history and private export passed.");
} finally {
  await db.end();
}
