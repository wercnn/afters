// Download all: the newest zip the worker built for the event (ADR-0018). As the user (RLS) so non-members
// get 404, then the latest build_zip job (any status) via the service role, which must be done; redirects to a 60 s presigned GET.
import { NextResponse } from "next/server";
import { DOWNLOAD_EXPIRES_SECONDS, headObject, presignGet } from "@/lib/storage";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { data: event } = await supabase.from("events").select("title").eq("id", id).maybeSingle();
  if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: jobs } = await supabaseAdmin().from("jobs").select("id, status")
    .eq("type", "build_zip").eq("payload->>event_id", id)
    .order("id", { ascending: false }).limit(1);
  // Only the latest job counts: while a rebuild is pending (e.g. after a delete) an older zip may be stale.
  const key = jobs?.[0]?.status === "done" ? `events/${id}/zips/${jobs[0].id}.zip` : null;
  if (!key || (await headObject(key)) === null) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const safe = event.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim() || "event";
  const url = await presignGet(key, { expiresIn: DOWNLOAD_EXPIRES_SECONDS, downloadName: `${safe}.zip` });
  return NextResponse.redirect(url, 302);
}
