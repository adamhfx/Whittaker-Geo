import assert from "node:assert/strict";
import test from "node:test";
import { AuthFlowError, resolveGoogleAccount } from "../lib/auth-account-link";

type FixtureUser = { id: string; email: string; emailVerifiedAt: string };

const legacyUser: FixtureUser = {
  id: "58bf3624-67dd-4a20-877d-9d15cd3978b6",
  email: "owner@example.com",
  emailVerifiedAt: "2025-01-03T00:00:00.000Z",
};

test("a known Google subject keeps its imported user UUID", () => {
  const selected = resolveGoogleAccount(legacyUser, [], false);
  assert.equal(selected?.id, legacyUser.id);
});

test("a unique verified email reuses its imported user UUID", () => {
  const selected = resolveGoogleAccount(null, [legacyUser], false);
  assert.equal(selected?.id, legacyUser.id);
});

test("duplicate normalized verified email matches fail closed", () => {
  const duplicate = { ...legacyUser, id: "ae58a83f-6c1a-4997-890c-c07d2874a92a" };
  assert.throws(
    () => resolveGoogleAccount(null, [legacyUser, duplicate], false),
    (error: unknown) => error instanceof AuthFlowError && error.code === "account_ambiguous",
  );
});

test("email alone cannot attach a second Google subject to an account", () => {
  assert.throws(
    () => resolveGoogleAccount(null, [legacyUser], true),
    (error: unknown) => error instanceof AuthFlowError && error.code === "account_ambiguous",
  );
});
