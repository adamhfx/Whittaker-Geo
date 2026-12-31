import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), "whittaker-preview-"));
  const source = {
    id: "fixture", version: "2.2.0-candidate.1", name: "Fixture", description: "Fixture",
    releaseStatus: "review_required", runtimeSha256: "a".repeat(64),
    groups: [{ id: "reservoir", name: "Reservoir" }],
    fields: [{ id: "input", label: "Input", group: "reservoir", type: "number", default: 12,
      cell: "PRIVATE!A1", formula: "PRIVATE_FORMULA" }], outputs: [],
  };
  const approval = { calculator: source.id, activeVersion: source.version, runtimeSha256: source.runtimeSha256,
    approvedBy: "PRIVATE_REVIEWER", approvedAt: "2026-12-15T16:01:53Z" };
  await writeFile(join(folder, "source.json"), JSON.stringify(source));
  return { folder, source, approval };
}

test("generated preview uses a matching recorded approval without exposing private material", async () => {
  const { folder, approval } = await fixture();
  try {
    await writeFile(join(folder, "approval.json"), JSON.stringify(approval));
    const result = spawnSync(process.execPath, ["scripts/generate-preview-manifest.mjs", "--manifest", join(folder, "source.json"),
      "--approval-record", join(folder, "approval.json"), "--output", join(folder, "output.ts")]);
    assert.equal(result.status, 0, result.stderr.toString());
    const output = await readFile(join(folder, "output.ts"), "utf8");
    assert.match(output, /"releaseStatus": "approved"/);
    assert.match(output, /"approved": true/);
    for (const secret of ["PRIVATE!A1", "PRIVATE_FORMULA", "PRIVATE_REVIEWER", "a".repeat(64)]) assert.equal(output.includes(secret), false);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("candidate previews remain unapproved without an approval record", async () => {
  const { folder } = await fixture();
  try {
    const result = spawnSync(process.execPath, ["scripts/generate-preview-manifest.mjs", "--manifest", join(folder, "source.json"), "--output", join(folder, "output.ts")]);
    assert.equal(result.status, 0, result.stderr.toString());
    const output = await readFile(join(folder, "output.ts"), "utf8");
    assert.match(output, /"releaseStatus": "review_required"/);
    assert.match(output, /"approved": false/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("approval records for another version or workbook are rejected before writing a preview", async () => {
  const { folder, approval } = await fixture();
  try {
    for (const invalid of [ { ...approval, activeVersion: "older" }, { ...approval, runtimeSha256: "b".repeat(64) },
      { ...approval, approvedAt: "not-a-date" } ]) {
      await writeFile(join(folder, "approval.json"), JSON.stringify(invalid));
      const result = spawnSync(process.execPath, ["scripts/generate-preview-manifest.mjs", "--manifest", join(folder, "source.json"),
        "--approval-record", join(folder, "approval.json"), "--output", join(folder, "output.ts")]);
      assert.notEqual(result.status, 0);
      await assert.rejects(readFile(join(folder, "output.ts")), { code: "ENOENT" });
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});
