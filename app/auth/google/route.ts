import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { OAUTH_STATE_COOKIE, authSecret, cookieOptions, signedValue } from "@/lib/auth";
import { safeReturnPath } from "@/lib/auth-helpers";

function appOrigin(request: Request) {
  const value = process.env.APP_URL || request.url;
  const url = new URL(value);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1")
    throw new Error("INVALID_APP_URL");
  return url.origin;
}

export async function GET(request: NextRequest) {
  const origin = appOrigin(request);
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || !process.env.AUTH_SESSION_SECRET) {
    return NextResponse.redirect(new URL("/signin?error=oauth_unavailable", origin));
  }

  try {
    authSecret();
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const now = Math.floor(Date.now() / 1000);
    const next = safeReturnPath(request.nextUrl.searchParams.get("next"));
    const redirectUri = new URL("/auth/google/callback", origin).toString();
    const client = new OAuth2Client(clientId, clientSecret, redirectUri);
    const authUrl = client.generateAuthUrl({
      access_type: "online",
      include_granted_scopes: true,
      prompt: "select_account",
      response_type: "code",
      scope: ["openid", "email", "profile"],
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
    const response = NextResponse.redirect(authUrl);
    response.cookies.set(
      OAUTH_STATE_COOKIE,
      signedValue({ state, nonce, verifier, next, iat: now, exp: now + 600 }),
      cookieOptions(600, origin),
    );
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch {
    return NextResponse.redirect(new URL("/signin?error=oauth_unavailable", origin));
  }
}
