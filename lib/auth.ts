import "server-only";

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { database } from "./db";
import { AuthFlowError } from "./auth-account-link";

export const SESSION_COOKIE = "geoflow-session";
export const OAUTH_STATE_COOKIE = "geoflow-oauth-state";
export const SESSION_SECONDS = 60 * 60 * 24 * 7;

export type AuthUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
};

type SignedPayload = Record<string, unknown> & { iat: number; exp: number };

export function authSecret() {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SERVICE_NOT_CONFIGURED");
  return secret;
}

export function signedValue(payload: SignedPayload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", authSecret()).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readSignedValue<T extends SignedPayload>(value: string | undefined): T | null {
  if (!value) return null;
  const [body, signature, extra] = value.split(".");
  if (!body || !signature || extra !== undefined) return null;
  try {
    const expected = createHmac("sha256", authSecret()).update(body).digest();
    const received = Buffer.from(signature, "base64url");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) return null;
    if (payload.iat > now + 60 || payload.exp <= now || payload.exp <= payload.iat) return null;
    return payload;
  } catch {
    return null;
  }
}

export function cookieOptions(maxAge: number, origin?: string) {
  const configuredOrigin = origin || process.env.APP_URL || "";
  const secure = configuredOrigin.startsWith("https://") || process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

function cookieFromHeader(header: string | null, name: string) {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

async function sessionCookie(request?: Request) {
  if (request) return cookieFromHeader(request.headers.get("cookie"), SESSION_COOKIE);
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

function validSessionToken(token: string | undefined): token is string {
  return Boolean(token && /^[A-Za-z0-9_-]{40,80}$/.test(token));
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { rowCount } = await database().query(
    `insert into auth.auth_sessions (id, token_hash, user_id, expires_at, revoked_at, created_at)
     select $1, $2, id, now() + interval '7 days', null, now()
       from auth.app_users
      where id = $3 and email is not null and email_verified_at is not null
        and deleted_at is null and not is_anonymous and not is_sso_user
        and (banned_until is null or banned_until <= now())`,
    [randomUUID(), tokenHash, userId],
  );
  if (rowCount !== 1) throw new AuthFlowError("account_unavailable");
  return token;
}

export async function revokeSession(request?: Request) {
  const token = await sessionCookie(request);
  if (!validSessionToken(token)) return;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await database().query(
    `update auth.auth_sessions set revoked_at = now()
      where token_hash = $1 and revoked_at is null`,
    [tokenHash],
  );
}

export function clearSessionCookie(response: NextResponse, origin?: string) {
  response.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(0, origin), maxAge: 0 });
}

export async function currentUser(request?: Request): Promise<AuthUser | null> {
  const token = await sessionCookie(request);
  if (!validSessionToken(token)) return null;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { rows } = await database().query<{
    id: string;
    email: string | null;
    email_verified_at: Date | string | null;
    name: string | null;
    avatar_url: string | null;
  }>(
    `select u.id, u.email, u.email_verified_at, u.name, u.avatar_url
       from auth.auth_sessions s
       join auth.app_users u on u.id = s.user_id
      where s.token_hash = $1 and s.revoked_at is null
        and s.expires_at > now() and u.email_verified_at is not null
        and u.deleted_at is null and not u.is_anonymous and not u.is_sso_user
        and (u.banned_until is null or u.banned_until <= now())
      limit 1`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row || !row.email || !row.email_verified_at) return null;
  return {
    id: row.id,
    email: row.email,
    emailVerified: true,
    name: row.name,
    avatarUrl: row.avatar_url,
  };
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const expected = new URL(process.env.APP_URL || request.url).origin;
  if (!origin || origin === "null" || origin !== expected) {
    const error = new Error("BAD_ORIGIN");
    Object.assign(error, { status: 403 });
    throw error;
  }
}

/** Proxy headers can contain client-supplied IPs; rate limiting uses the auth token table globally. */
export function requestIp(_request: Request) {
  return null;
}
