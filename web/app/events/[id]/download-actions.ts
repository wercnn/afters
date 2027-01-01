"use server";
// One download button (ADR-0024), server side. Thin over lib/download-core.ts, which takes the clients. Returns plain
// values and never redirects; signed out is a value too, so the button can say so. Wired into the UI in 1.8yb.
import { downloadStatusCore, requestDownloadCore, type RequestResult, type StatusResult } from "@/lib/download-core";
import { headObject } from "@/lib/storage";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

async function deps() {
  const user = await supabaseForUser();
  const { data: { user: me } } = await user.auth.getUser();
  return me ? { me, d: { user, admin: supabaseAdmin(), head: headObject } } : null;
}

/** `scope` is "all" or a list of photo ids. Two or more photos; one photo is a plain link, never a zip. */
export async function requestDownload(eventId: string, scope: "all" | string[]): Promise<RequestResult | { kind: "signed-out" }> {
  const ctx = await deps();
  return ctx ? requestDownloadCore(ctx.d, ctx.me.id, eventId, scope) : { kind: "signed-out" };
}

export async function downloadStatus(eventId: string, jobId: number): Promise<StatusResult | { kind: "signed-out" }> {
  const ctx = await deps();
  return ctx ? downloadStatusCore(ctx.d, ctx.me.id, eventId, jobId) : { kind: "signed-out" };
}
