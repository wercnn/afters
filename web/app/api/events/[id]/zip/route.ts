// Download all: the newest zip the worker built for the event (ADR-0018). As the user (RLS) so non-members
// get nothing, then the latest build_zip job (any status) via the service role, which must be done; redirects to a 60 s presigned GET.
// People tap this as a link, so every failure is a redirect to a page, never JSON: signed out -> sign-in,
// anything else -> the event with ?error=download (or home if the event isn't visible; a failed read is not that).
// With ?job=<id> it serves a selection zip instead (1.6g): only that job's, only to the person who asked, only
// while it is under 24 hours old. It is never used as the event's "Download all".
import { NextResponse } from "next/server";
import { DOWNLOAD_EXPIRES_SECONDS, headObject, presignGet } from "@/lib/storage";
import { readOutcome } from "@/lib/read";
import { selectionJobId, selectionKey, selectionState } from "@/lib/selection";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const go = (path: string) => NextResponse.redirect(new URL(path, req.url), 302);
  const back = `/events/${id}?error=download`;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return go(`/signin?next=${encodeURIComponent(`/events/${id}`)}`);
  const read = readOutcome(await supabase.from("events").select("title").eq("id", id).maybeSingle(), "event");
  // A failed read is not "no such event": send them to the event with the message, home only for a real null
  // (or an invalid id, Postgres 22P02).
  // The cause (the database error) goes to the server log only, never into the redirect.
  if (read.kind === "failed") { console.error("zip", read.message, read.cause); return go(back); }
  if (read.kind === "missing") return go("/");
  const event = read.data;
  const safe = event.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim() || "event";
  const jobParam = new URL(req.url).searchParams.get("job");
  if (jobParam !== null) {
    const jobId = selectionJobId(jobParam);
    if (jobId === null) return go(back);
    try {
      const { data: job } = await supabaseAdmin().from("jobs").select("id, status, created_at, payload")
        .eq("id", jobId).eq("type", "build_selection_zip").eq("payload->>event_id", id)
        .eq("payload->>requested_by", user.id).maybeSingle();
      if (!job) return go(back);
      const key = selectionKey(id, jobId);
      const state = selectionState(job, job.status === "done" && (await headObject(key)) !== null, Date.now());
      if (state.state !== "ready") return go(back);
      const name = `${safe} (${state.count} ${state.count === 1 ? "photo" : "photos"}).zip`;
      return NextResponse.redirect(await presignGet(key, { expiresIn: DOWNLOAD_EXPIRES_SECONDS, downloadName: name }), 302);
    } catch (e) {
      console.error("selection zip download failed", e);
      return go(back);
    }
  }
  try {
    const { data: jobs } = await supabaseAdmin().from("jobs").select("id, status")
      .eq("type", "build_zip").eq("payload->>event_id", id)
      .order("id", { ascending: false }).limit(1);
    // Only the latest job counts: while a rebuild is pending (e.g. after a delete) an older zip may be stale.
    const key = jobs?.[0]?.status === "done" ? `events/${id}/zips/${jobs[0].id}.zip` : null;
    if (!key || (await headObject(key)) === null) return go(back);
    const url = await presignGet(key, { expiresIn: DOWNLOAD_EXPIRES_SECONDS, downloadName: `${safe}.zip` });
    return NextResponse.redirect(url, 302);
  } catch (e) {
    console.error("zip download failed", e);
    return go(back);
  }
}
