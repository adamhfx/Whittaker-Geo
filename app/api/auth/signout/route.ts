import { NextResponse } from "next/server";
import { assertSameOrigin, clearSessionCookie, revokeSession } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await revokeSession(request);
    const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    const status = (error as { status?: number })?.status ?? 500;
    return NextResponse.json({ error: status === 403 ? "Invalid request origin." : "Sign out failed." }, { status });
  }
}
