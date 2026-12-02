import { timingSafeEqual } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { NextResponse, type NextRequest } from "next/server";
import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  SESSION_SECONDS,
  cookieOptions,
  createSession,
  readSignedValue,
} from "@/lib/auth";
import { AuthFlowError, beginGoogleMailboxProof, signInWithTrustedGoogle, type GoogleIdentity } from "@/lib/auth-identity";
import { requestIp } from "@/lib/auth";
import { safeReturnPath } from "@/lib/auth-helpers";

type OAuthState = {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  iat: number;
  exp: number;
};

function appOrigin(request: Request) {
  return new URL(process.env.APP_URL || request.url).origin;
}

function constantTimeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function errorRedirect(request: Request, code: string) {
  const response = NextResponse.redirect(new URL(`/signin?error=${encodeURIComponent(code)}`, appOrigin(request)));
  response.cookies.set(OAUTH_STATE_COOKIE, "", { ...cookieOptions(0, appOrigin(request)), maxAge: 0 });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

async function sessionRedirect(request: Request, userId: string, next: string) {
  const origin = appOrigin(request);
  const response = NextResponse.redirect(new URL(safeReturnPath(next), origin));
  response.cookies.set(SESSION_COOKIE, await createSession(userId), cookieOptions(SESSION_SECONDS, origin));
  response.cookies.set(OAUTH_STATE_COOKIE, "", { ...cookieOptions(0, origin), maxAge: 0 });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: NextRequest) {
  const origin = appOrigin(request);
  const query = request.nextUrl.searchParams;
  const providerError = query.get("error");
  const code = query.get("code");
  const returnedState = query.get("state");
  const saved = readSignedValue<OAuthState>(request.cookies.get(OAUTH_STATE_COOKIE)?.value);
  if (providerError) return errorRedirect(request, "oauth_failed");
  if (!code || !returnedState || !saved || !constantTimeEqual(saved.state, returnedState))
    return errorRedirect(request, "oauth_state");

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return errorRedirect(request, "oauth_unavailable");

  try {
    const redirectUri = new URL("/auth/google/callback", origin).toString();
    const client = new OAuth2Client(clientId, clientSecret, redirectUri);
    const { tokens } = await client.getToken({ code, codeVerifier: saved.verifier });
    if (!tokens.id_token) return errorRedirect(request, "oauth_failed");
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    const claims = ticket.getPayload();
    if (!claims || !claims.sub || !claims.nonce || !constantTimeEqual(claims.nonce, saved.nonce))
      return errorRedirect(request, "oauth_state");

    const identity: GoogleIdentity & { hostedDomain?: string | null } = {
      subject: claims.sub,
      email: claims.email ?? "",
      emailVerified: claims.email_verified === true,
      name: claims.name ?? null,
      avatarUrl: claims.picture ?? null,
      hostedDomain: claims.hd ?? null,
    };
    let user;
    try {
      user = await signInWithTrustedGoogle(identity);
    } catch (error) {
      if (!(error instanceof AuthFlowError) || error.code !== "verify_google_email") throw error;
      const proof = await beginGoogleMailboxProof(identity, safeReturnPath(saved.next), requestIp(request));
      if (proof.verificationRequired) return errorRedirect(request, "verify_google_email");
      user = proof.user!;
    }
    return await sessionRedirect(request, user.id, saved.next);
  } catch (error) {
    if (error instanceof AuthFlowError && error.code === "account_ambiguous")
      return errorRedirect(request, "account_ambiguous");
    if (error instanceof AuthFlowError && error.code === "email_unavailable")
      return errorRedirect(request, "email_unavailable");
    if (error instanceof Error && ["SERVICE_NOT_CONFIGURED", "EMAIL_DELIVERY_FAILED"].includes(error.message))
      return errorRedirect(request, "email_unavailable");
    console.error(JSON.stringify({ event: "google_auth_failed" }));
    return errorRedirect(request, "oauth_failed");
  }
}
