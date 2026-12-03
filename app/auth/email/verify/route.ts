import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  assertSameOrigin,
  createSession,
  SESSION_COOKIE,
  SESSION_SECONDS,
  cookieOptions,
} from "@/lib/auth";
import { AuthFlowError, consumeEmailLink } from "@/lib/auth-identity";
import { safeReturnPath } from "@/lib/auth-helpers";

function appOrigin(request: Request) {
  return new URL(process.env.APP_URL || request.url).origin;
}

function redirectWithError(request: Request, code: string) {
  const response = NextResponse.redirect(
    new URL(`/signin?error=${encodeURIComponent(code)}`, appOrigin(request)),
    303,
  );
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function confirmationPage() {
  const brand = escapeHtml(process.env.AUTH_BRAND_NAME?.trim() || "Whittaker Geo");
  const nonce = randomBytes(18).toString("base64");
  const script = `(()=>{const token=new URLSearchParams(location.hash.slice(1)).get("token")||"";history.replaceState(null,"",location.pathname);const input=document.getElementById("token");const button=document.getElementById("continue");const status=document.getElementById("status");if(/^[A-Za-z0-9_-]{43}$/.test(token)){input.value=token;button.disabled=false;}else{status.textContent="This sign-in link is invalid or incomplete. Request a new link and try again.";}})();`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Confirm sign-in · ${brand}</title><style>body{font:16px system-ui,sans-serif;background:#f5f7fa;color:#17283c;margin:0;min-height:100vh;display:grid;place-items:center}.card{background:white;border:1px solid #dfe5eb;border-radius:16px;max-width:440px;margin:24px;padding:32px;box-shadow:0 12px 36px #122c4510}button{background:#183c5a;color:white;border:0;border-radius:8px;padding:13px 18px;font:600 15px system-ui,sans-serif;cursor:pointer}button:disabled{opacity:.5;cursor:not-allowed}p{line-height:1.55;color:#526170}</style></head><body><main class="card"><h1>Confirm your sign-in</h1><p>Continue to finish signing in to ${brand}. This link can only be used once.</p><p id="status" role="status">Preparing your one-time link…</p><form method="post" action="/auth/email/verify"><input id="token" type="hidden" name="token" value=""><button id="continue" type="submit" disabled>Continue to ${brand}</button></form></main><script nonce="${nonce}">${script}</script></body></html>`;
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // Send only the origin on the form POST, never the email token in Referer.
      "Referrer-Policy": "origin",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}

/** Email tokens live in the URL fragment so neither the request nor access logs see them. */
export async function GET(_request: NextRequest) {
  return confirmationPage();
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/x-www-form-urlencoded"))
      return redirectWithError(request, "bad_link");
    const body = await request.text();
    if (body.length > 10_000) return redirectWithError(request, "bad_link");
    const token = new URLSearchParams(body).get("token") ?? "";
    const { user, returnTo } = await consumeEmailLink(token);
    const origin = appOrigin(request);
    const response = NextResponse.redirect(new URL(safeReturnPath(returnTo), origin), 303);
    response.cookies.set(SESSION_COOKIE, await createSession(user.id), cookieOptions(SESSION_SECONDS, origin));
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    const code = error instanceof AuthFlowError ? error.code : "auth_unavailable";
    if (!(error instanceof AuthFlowError)) console.error(JSON.stringify({ event: "email_link_verify_failed" }));
    return redirectWithError(request, code);
  }
}
