// Sign out of this device only (scope "local"): clears this browser's session cookies first, then tells the auth
// server to revoke this session's refresh token (other devices stay signed in). A plain form POST from the menu, answered with a redirect, so the browser does a full
// page load of /signin and nothing of the old page can stay on screen. Cross-site requests are refused
// (otherwise any site could sign a user out with a hidden form).
import { NextResponse, type NextRequest } from "next/server";
import { supabaseForUser } from "@/lib/supabase-server";

export async function POST(request: NextRequest) {
  // Compare hosts, as Next's own server-action check does: behind a proxy the scheme or internal host can differ.
  const origin = request.headers.get("origin");
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(",")[0].trim() ?? null;
  let originHost: string | null = null;
  try { originHost = origin && origin !== "null" ? new URL(origin).host : null; } catch { originHost = null; }
  const sameOrigin = origin !== null
    ? originHost !== null && originHost === host
    : request.headers.get("sec-fetch-site") === "same-origin";
  if (!sameOrigin) return new NextResponse("Forbidden", { status: 403 });
  await (await supabaseForUser()).auth.signOut({ scope: "local" });
  // 303: the browser follows the POST with a GET.
  return NextResponse.redirect(new URL("/signin", request.nextUrl.origin), 303);
}

export function GET() {
  return new NextResponse("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}
