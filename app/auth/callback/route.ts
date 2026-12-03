import { NextResponse } from "next/server";

/** Old Supabase email/OAuth callbacks can no longer mint Render sessions. */
export async function GET(request: Request) {
  const origin = new URL(process.env.APP_URL || request.url).origin;
  const destination = new URL("/signin?error=legacy_link", origin);
  const response = NextResponse.redirect(destination);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
