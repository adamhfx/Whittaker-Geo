import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { database, transaction } from "./db";
import type { AuthUser } from "./auth";
import { AuthFlowError, resolveGoogleAccount } from "./auth-account-link";
export { AuthFlowError } from "./auth-account-link";

export type GoogleIdentity = {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
};

type DbUser = {
  id: string;
  email: string | null;
  email_verified_at: Date | string | null;
  name: string | null;
  avatar_url: string | null;
  auth_allowed?: boolean;
};

export function normalizeEmail(email: string) {
  return email.trim().normalize("NFKC").toLowerCase();
}

function emailIsValid(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function googleEmailIsTrusted(identity: GoogleIdentity & { hostedDomain?: string | null }) {
  if (!identity.emailVerified) return false;
  const email = normalizeEmail(identity.email);
  if (email.endsWith("@gmail.com")) return true;
  const domain = email.split("@")[1];
  return Boolean(identity.hostedDomain && domain === identity.hostedDomain.toLowerCase());
}

function imageUrl(value: string | null) {
  return value && value.length <= 2048 && /^https:\/\//i.test(value) ? value : null;
}

async function lock(client: PoolClient, key: string) {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
}

async function verifiedUserByEmail(client: PoolClient, emailNormalized: string) {
  const { rows: matches } = await client.query<DbUser>(
    `select id, email, email_verified_at, name, avatar_url,
            (email is not null and email_verified_at is not null
             and deleted_at is null and is_anonymous = false and is_sso_user = false
             and (banned_until is null or banned_until <= now())) as auth_allowed
       from auth.app_users
      where email_normalized = $1
      order by created_at
      limit 2 for update`,
    [emailNormalized],
  );
  if (matches.length > 1) throw new AuthFlowError("account_ambiguous");
  const identity = await client.query<{ user_id: string }>(
    `select user_id from auth.auth_identities
      where provider = 'email' and subject = $1
      limit 1 for update`,
    [emailNormalized],
  );
  let identityUser: (typeof matches)[number] | null = null;
  if (identity.rows[0]) {
    const { rows } = await client.query<DbUser>(
      `select id, email, email_verified_at, name, avatar_url
              , (email is not null and email_verified_at is not null
                 and deleted_at is null and is_anonymous = false and is_sso_user = false
                 and (banned_until is null or banned_until <= now())) as auth_allowed
         from auth.app_users
        where id = $1
        limit 1 for update`,
      [identity.rows[0].user_id],
    );
    identityUser = rows[0] ?? null;
  }
  if (matches[0] && !matches[0].auth_allowed) throw new AuthFlowError("account_unavailable");
  if (identityUser && !identityUser.auth_allowed) throw new AuthFlowError("account_unavailable");
  if (matches[0] && identityUser && matches[0].id !== identityUser.id)
    throw new AuthFlowError("account_ambiguous");
  return matches[0] ?? identityUser;
}

async function createUser(
  client: PoolClient,
  email: string,
  emailNormalized: string,
  name: string | null,
  avatarUrl: string | null,
) {
  const id = randomUUID();
  const { rows } = await client.query(
    `insert into auth.app_users
       (id, email, email_normalized, email_verified_at, name, avatar_url,
        created_at, updated_at, last_sign_in_at)
     values ($1, $2, $3, now(), $4, $5, now(), now(), now())
     returning id, email, email_verified_at, name, avatar_url`,
    [id, email, emailNormalized, name, imageUrl(avatarUrl)],
  );
  return rows[0];
}

async function markSignIn(client: PoolClient, id: string, name: string | null, avatarUrl: string | null) {
  const { rows } = await client.query(
    `update auth.app_users
        set last_sign_in_at = now(), updated_at = now(),
            name = coalesce(nullif(name, ''), $2),
            avatar_url = coalesce(avatar_url, $3)
      where id = $1
        and email is not null and email_verified_at is not null
        and deleted_at is null and not is_anonymous and not is_sso_user
        and (banned_until is null or banned_until <= now())
      returning id, email, email_verified_at, name, avatar_url`,
    [id, name, imageUrl(avatarUrl)],
  );
  if (!rows[0]) throw new AuthFlowError("account_unavailable");
  return rows[0];
}

async function upsertEmailIdentity(client: PoolClient, email: string, normalized: string, userId: string) {
  await client.query(
    `insert into auth.auth_identities
       (id, provider, subject, user_id, email, email_verified, identity_data, created_at, updated_at)
     values ($1, 'email', $2, $3, $4, true, $5::jsonb, now(), now())
     on conflict (provider, subject) do nothing`,
    [randomUUID(), normalized, userId, email, JSON.stringify({ email })],
  );
  const { rows } = await client.query<{ user_id: string }>(
    `select user_id from auth.auth_identities where provider = 'email' and subject = $1`,
    [normalized],
  );
  if (rows[0]?.user_id !== userId) throw new AuthFlowError("account_ambiguous");
}

async function upsertGoogleIdentity(client: PoolClient, identity: GoogleIdentity, userId: string) {
  const normalized = normalizeEmail(identity.email);
  const email = identity.email.trim();
  const identityData = JSON.stringify({
    sub: identity.subject,
    email,
    email_verified: identity.emailVerified,
    name: identity.name,
    picture: imageUrl(identity.avatarUrl),
  });
  await client.query(
    `insert into auth.auth_identities
       (id, provider, subject, user_id, email, email_verified, identity_data, created_at, updated_at)
     values ($1, 'google', $2, $3, $4, true, $5::jsonb, now(), now())
     on conflict (provider, subject) do nothing`,
    [randomUUID(), identity.subject, userId, email, identityData],
  );
  const { rows } = await client.query<{ user_id: string }>(
    `select user_id from auth.auth_identities where provider = 'google' and subject = $1`,
    [identity.subject],
  );
  if (rows[0]?.user_id !== userId) throw new AuthFlowError("account_ambiguous");
  await client.query(
    `update auth.auth_identities
        set email = $3, email_verified = true, identity_data = $4::jsonb, updated_at = now()
      where provider = 'google' and subject = $1 and user_id = $2`,
    [identity.subject, userId, email, identityData],
  );
}

async function findGoogleSubject(client: PoolClient, subject: string) {
  const { rows } = await client.query(
    `select u.id, u.email, u.email_verified_at, u.name, u.avatar_url
       from auth.auth_identities i
       join auth.app_users u on u.id = i.user_id
      where i.provider = 'google' and i.subject = $1
      limit 1 for update of i, u`,
    [subject],
  );
  return rows[0] ?? null;
}

function authUser(row: any): AuthUser {
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified_at),
    name: row.name ?? null,
    avatarUrl: row.avatar_url ?? null,
  };
}

export async function signInWithTrustedGoogle(identity: GoogleIdentity & { hostedDomain?: string | null }) {
  if (!identity.subject) throw new AuthFlowError("oauth_failed");
  const user = await transaction(async (client) => {
    await lock(client, `google:${identity.subject}`);
    const existing = await findGoogleSubject(client, identity.subject);
    if (existing) return markSignIn(client, existing.id, identity.name, identity.avatarUrl);
    if (!identity.email || !identity.emailVerified || !emailIsValid(identity.email))
      throw new AuthFlowError("oauth_failed");
    const normalized = normalizeEmail(identity.email);
    if (!googleEmailIsTrusted(identity)) throw new AuthFlowError("verify_google_email");
    await lock(client, `email:${normalized}`);
    const matching = await verifiedUserByEmail(client, normalized);
    const otherGoogleIdentity = matching
      ? await client.query(
          `select 1 from auth.auth_identities
            where provider = 'google' and user_id = $1 and subject <> $2 limit 1`,
          [matching.id, identity.subject],
        )
      : null;
    const selected = resolveGoogleAccount(null, matching ? [matching] : [], Boolean(otherGoogleIdentity?.rows[0]));
    const row = selected ?? await createUser(client, identity.email.trim(), normalized, identity.name, identity.avatarUrl);
    await upsertGoogleIdentity(client, identity, row.id);
    return markSignIn(client, row.id, identity.name, identity.avatarUrl);
  });
  return authUser(user);
}

export async function beginGoogleMailboxProof(
  identity: GoogleIdentity,
  nextPath: string,
  requestIp: string | null,
) {
  if (!identity.email || !emailIsValid(identity.email)) throw new AuthFlowError("oauth_failed");
  const normalized = normalizeEmail(identity.email);
  const subject = identity.subject;
  const existing = await database().query(
    `select user_id from auth.auth_identities where provider = 'google' and subject = $1 limit 1`,
    [subject],
  );
  if (existing.rows[0]) return { user: await signInWithTrustedGoogle(identity), verificationRequired: false };
  const token = await createEmailChallenge({
    email: identity.email,
    emailNormalized: normalized,
    returnTo: nextPath,
    purpose: "google_link",
    providerSubject: subject,
    providerName: identity.name,
    providerAvatarUrl: identity.avatarUrl,
    requestIp,
  });
  await sendEmailLink(identity.email, token);
  return { user: null, verificationRequired: true };
}

type ChallengeInput = {
  email: string;
  emailNormalized: string;
  returnTo: string;
  purpose: "login" | "google_link";
  providerSubject?: string | null;
  providerName?: string | null;
  providerAvatarUrl?: string | null;
  requestIp: string | null;
};

async function createEmailChallenge(input: ChallengeInput) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const rateLimited = await transaction(async (client) => {
    await lock(client, "email-link-global");
    await lock(client, `email-link:${input.emailNormalized}`);
    const { rows } = await client.query<{ email_count: number; global_count: number }>(
      `select count(*) filter (where email_normalized = $1)::int as email_count,
              count(*)::int as global_count
         from auth.auth_email_tokens
        where created_at > now() - interval '10 minutes'`,
      [input.emailNormalized],
    );
    const counts = rows[0];
    if (counts && (counts.email_count >= 3 || counts.global_count >= 100)) return true;
    await client.query(`delete from auth.auth_email_tokens where created_at < now() - interval '30 days'`);
    await client.query(
      `insert into auth.auth_email_tokens
         (id, token_hash, email, email_normalized, return_to, purpose,
          provider_subject, provider_name, provider_avatar_url, request_ip,
          expires_at, consumed_at, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + interval '15 minutes', null, now())`,
      [
        randomUUID(), tokenHash, input.email.trim(), input.emailNormalized, input.returnTo,
        input.purpose, input.providerSubject ?? null, input.providerName ?? null,
        imageUrl(input.providerAvatarUrl ?? null), input.requestIp,
      ],
    );
    return false;
  });
  if (rateLimited) throw new AuthFlowError("email_unavailable");
  return token;
}

async function sendEmailLink(email: string, token: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.AUTH_EMAIL_FROM;
  if (!apiKey || !from) throw new Error("SERVICE_NOT_CONFIGURED");
  const appUrl = process.env.APP_URL;
  if (!appUrl) throw new Error("SERVICE_NOT_CONFIGURED");
  const link = new URL("/auth/email/verify", appUrl);
  link.hash = new URLSearchParams({ token }).toString();
  const url = link.toString();
  const brand = process.env.AUTH_BRAND_NAME?.trim() || "Whittaker Geoscience";
  const escapedBrand = brand.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    cache: "no-store",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `Your ${brand} sign-in link`,
      text: `Use this one-time link to sign in to ${brand}. It expires in 15 minutes.\n\n${url}\n\nIf you did not request this link, you can ignore this email.`,
      html: `<p>Use this one-time link to sign in to ${escapedBrand}. It expires in 15 minutes.</p><p><a href="${url.replaceAll("&", "&amp;")}">Sign in to ${escapedBrand}</a></p><p>If you did not request this link, you can ignore this email.</p>`,
    }),
  });
  if (!response.ok) {
    console.error(JSON.stringify({ event: "auth_email_delivery_failed", status: response.status }));
    throw new Error("EMAIL_DELIVERY_FAILED");
  }
}

export async function requestEmailLink(
  email: string,
  returnTo: string,
  requestIp: string | null,
) {
  const normalized = normalizeEmail(email);
  if (!emailIsValid(normalized)) throw new AuthFlowError("invalid_email");
  const token = await createEmailChallenge({
    email: email.trim(),
    emailNormalized: normalized,
    returnTo,
    purpose: "login",
    requestIp,
  });
  await sendEmailLink(email.trim(), token);
}

export async function consumeEmailLink(token: string) {
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) throw new AuthFlowError("bad_link");
  const hash = createHash("sha256").update(token).digest("hex");
  const result = await transaction<{ error?: string; user?: AuthUser; returnTo?: string }>(async (client) => {
    const { rows } = await client.query<{
      id: string;
      email: string;
      email_normalized: string;
      return_to: string;
      purpose: string;
      provider_subject: string | null;
      provider_name: string | null;
      provider_avatar_url: string | null;
      expires_at: Date | string;
      consumed_at: Date | string | null;
    }>(
      `select id, email, email_normalized, return_to, purpose,
              provider_subject, provider_name, provider_avatar_url, expires_at, consumed_at
         from auth.auth_email_tokens
        where token_hash = $1
        limit 1 for update`,
      [hash],
    );
    const challenge = rows[0];
    if (!challenge) return { error: "bad_link" as const };
    if (challenge.consumed_at) return { error: "bad_link" as const };
    const expiresAt = challenge.expires_at instanceof Date
      ? challenge.expires_at.getTime()
      : new Date(challenge.expires_at).getTime();
    if (expiresAt <= Date.now()) {
      await client.query(`update auth.auth_email_tokens set consumed_at = now() where id = $1`, [challenge.id]);
      return { error: "expired_link" as const };
    }
    if (challenge.purpose !== "login" && challenge.purpose !== "google_link") {
      await client.query(`update auth.auth_email_tokens set consumed_at = now() where id = $1`, [challenge.id]);
      return { error: "bad_link" as const };
    }
    if (challenge.purpose === "google_link" && !challenge.provider_subject) {
      await client.query(`update auth.auth_email_tokens set consumed_at = now() where id = $1`, [challenge.id]);
      return { error: "bad_link" as const };
    }

    try {
      let user: any;
      if (challenge.purpose === "google_link") {
        const providerSubject = challenge.provider_subject!;
        await lock(client, `google:${providerSubject}`);
        await lock(client, `email:${challenge.email_normalized}`);
        const existing = await findGoogleSubject(client, providerSubject);
        const existingIdentity = await client.query<{ user_id: string }>(
          `select user_id from auth.auth_identities where provider = 'google' and subject = $1 limit 1`,
          [providerSubject],
        );
        if (existingIdentity.rows[0] && !existing) throw new AuthFlowError("account_ambiguous");
        if (existing) {
          const currentEmail = await client.query<{ email_normalized: string | null }>(
            `select email_normalized from auth.app_users where id = $1`, [existing.id],
          );
          if (currentEmail.rows[0]?.email_normalized !== challenge.email_normalized)
            throw new AuthFlowError("account_ambiguous");
          user = await markSignIn(client, existing.id, challenge.provider_name, challenge.provider_avatar_url);
        } else {
          user = await verifiedUserByEmail(client, challenge.email_normalized);
          const otherGoogleIdentity = user
            ? await client.query(
                `select 1 from auth.auth_identities
                  where provider = 'google' and user_id = $1 and subject <> $2 limit 1`,
                [user.id, providerSubject],
              )
            : null;
          user = resolveGoogleAccount(null, user ? [user] : [], Boolean(otherGoogleIdentity?.rows[0]));
          if (!user) {
            user = await createUser(
              client, challenge.email, challenge.email_normalized,
              challenge.provider_name, challenge.provider_avatar_url,
            );
          }
          await upsertGoogleIdentity(client, {
            subject: providerSubject,
            email: challenge.email,
            emailVerified: true,
            name: challenge.provider_name,
            avatarUrl: challenge.provider_avatar_url,
          }, user.id);
          user = await markSignIn(client, user.id, challenge.provider_name, challenge.provider_avatar_url);
        }
      } else {
        await lock(client, `email:${challenge.email_normalized}`);
        user = await verifiedUserByEmail(client, challenge.email_normalized);
        if (!user) user = await createUser(client, challenge.email, challenge.email_normalized, null, null);
        await upsertEmailIdentity(client, challenge.email, challenge.email_normalized, user.id);
        user = await markSignIn(client, user.id, null, null);
      }
      await client.query(`update auth.auth_email_tokens set consumed_at = now() where id = $1`, [challenge.id]);
      return { user: authUser(user), returnTo: challenge.return_to };
    } catch (error) {
      if (error instanceof AuthFlowError) {
        await client.query(`update auth.auth_email_tokens set consumed_at = now() where id = $1`, [challenge.id]);
        return { error: error.code as "account_ambiguous" };
      }
      throw error;
    }
  });
  if (result.error) throw new AuthFlowError(result.error);
  if (!result.user || typeof result.returnTo !== "string") throw new AuthFlowError("bad_link");
  return { user: result.user, returnTo: result.returnTo };
}
