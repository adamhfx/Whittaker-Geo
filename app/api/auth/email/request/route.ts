import { NextResponse } from "next/server";
import { assertSameOrigin, requestIp } from "@/lib/auth";
import { AuthFlowError, requestEmailLink } from "@/lib/auth-identity";
import { safeReturnPath } from "@/lib/auth-helpers";

function failure(code: string, status: number) {
  return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json"))
      return failure("invalid_request", 400);
    const text = await request.text();
    if (text.length > 10_000) return failure("invalid_request", 413);
    let body: any;
    try { body = JSON.parse(text); } catch { return failure("invalid_request", 400); }
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    if (!email || email.length > 254) return failure("invalid_email", 400);
    const next = typeof body?.next === "string" ? body.next : body?.returnTo;
    try {
      await requestEmailLink(email, safeReturnPath(typeof next === "string" ? next : null), requestIp(request));
    } catch (error) {
      if (error instanceof AuthFlowError && error.code === "invalid_email")
        return failure("invalid_email", 400);
      if (error instanceof AuthFlowError && error.code === "email_unavailable")
        return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
      console.error(JSON.stringify({ event: "email_link_request_failed" }));
      return failure("email_unavailable", 503);
    }
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const status = (error as { status?: number })?.status ?? 500;
    return failure(status === 403 ? "invalid_origin" : "auth_unavailable", status);
  }
}
