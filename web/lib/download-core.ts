// One download button (ADR-0024): what "press Download" does on the server, over clients passed in so it can be
// tested against the local database. `user` acts as the signed-in person (RLS decides what they see); `admin` is the
// service role (jobs). Never redirects and never throws to the caller of the actions: errors are values.
import type { SupabaseClient } from "@supabase/supabase-js";
import { downloadScope, jobView, sameSet, zipCurrent, type DownloadScope } from "./download";
import { chunk, SELECTION_KEEP_MS, SELECTION_READ_CHUNK, selectionKey } from "./selection";

export type Deps = { user: SupabaseClient; admin: SupabaseClient; head: (key: string) => Promise<number | null>; now?: number };
export type RequestResult =
  | { kind: "ready"; url: string }
  | { kind: "preparing"; jobId: number }
  | { kind: "error"; reason: "not-found" | "bad-scope" | "too-few" | "failed" };
export type StatusResult = { kind: "ready"; url: string } | { kind: "preparing" | "stuck" | "failed" | "gone" };

const JOB_COLUMNS = "id, status, created_at, updated_at, locked_at, run_after, payload";
const zipUrl = (eventId: string, jobId?: number) => `/api/events/${eventId}/zip${jobId === undefined ? "" : `?job=${jobId}`}`;

async function eventVisible(user: SupabaseClient, eventId: string) {
  const { data, error } = await user.from("events").select("id").eq("id", eventId).maybeSingle();
  if (error) {
    if (error.code === "22P02") return false; // not a uuid
    throw new Error(`event read failed: ${error.message}`);
  }
  return !!data;
}

async function latestEventZip(admin: SupabaseClient, eventId: string) {
  const { data, error } = await admin.from("jobs").select(JOB_COLUMNS).eq("type", "build_zip")
    .eq("payload->>event_id", eventId).order("id", { ascending: false }).limit(1);
  if (error) throw new Error(`zip job read failed: ${error.message}`);
  return data?.[0] ?? null;
}

export async function requestDownloadCore(deps: Deps, userId: string, eventId: string, rawScope: unknown): Promise<RequestResult> {
  const { user, admin, head } = deps;
  const now = deps.now ?? Date.now();
  const scope: DownloadScope | null = downloadScope(rawScope);
  if (!scope) return { kind: "error", reason: "bad-scope" };
  try {
    if (!(await eventVisible(user, eventId))) return { kind: "error", reason: "not-found" };
    if (scope === "all") {
      const job = await latestEventZip(admin, eventId);
      if (job) {
        const view = jobView(job, job.status === "done" && (await head(`events/${eventId}/zips/${job.id}.zip`)) !== null, now);
        if (view === "preparing") return { kind: "preparing", jobId: job.id };
        if (view === "ready") {
          const { data, error } = await user.from("photos").select("created_at").eq("event_id", eventId).eq("status", "ready").gt("created_at", job.created_at).limit(1);
          if (error) throw new Error(`photos read failed: ${error.message}`);
          if (zipCurrent(job, data ?? [])) return { kind: "ready", url: zipUrl(eventId) };
        }
      }
      const { data, error } = await admin.from("jobs").insert({ type: "build_zip", payload: { event_id: eventId } }).select("id").single();
      if (error || !data) throw new Error(`zip enqueue failed: ${error?.message}`);
      return { kind: "preparing", jobId: data.id };
    }

    // Only ready photos of this event that this person can see (RLS), read in slices so the URL stays short.
    const reads = await Promise.all(chunk(scope, SELECTION_READ_CHUNK).map((part) =>
      user.from("photos").select("id").eq("event_id", eventId).eq("status", "ready").in("id", part)));
    const failed = reads.find((r) => r.error);
    if (failed) throw new Error(`selection read failed: ${failed.error?.message}`);
    const photoIds = reads.flatMap((r) => (r.data ?? []).map((p) => p.id as string));
    if (photoIds.length < 2) return { kind: "error", reason: "too-few" };

    const since = new Date(now - SELECTION_KEEP_MS).toISOString();
    const { data: mine, error: jobsError } = await admin.from("jobs").select(JOB_COLUMNS).eq("type", "build_selection_zip")
      .eq("payload->>event_id", eventId).eq("payload->>requested_by", userId).gt("created_at", since)
      .order("id", { ascending: false }).limit(20);
    if (jobsError) throw new Error(`selection jobs read failed: ${jobsError.message}`);
    for (const job of mine ?? []) {
      if (!sameSet((job.payload as { photo_ids?: string[] }).photo_ids ?? [], photoIds)) continue;
      const view = jobView(job, job.status === "done" && (await head(selectionKey(eventId, job.id))) !== null, now);
      if (view === "ready") return { kind: "ready", url: zipUrl(eventId, job.id) };
      if (view === "preparing") return { kind: "preparing", jobId: job.id };
    }
    const { data, error } = await admin.from("jobs")
      .insert({ type: "build_selection_zip", payload: { event_id: eventId, photo_ids: photoIds, requested_by: userId } })
      .select("id").single();
    if (error || !data) throw new Error(`selection enqueue failed: ${error?.message}`);
    return { kind: "preparing", jobId: data.id };
  } catch (e) {
    console.error("request download failed", e);
    return { kind: "error", reason: "failed" };
  }
}

export async function downloadStatusCore(deps: Deps, userId: string, eventId: string, jobId: number): Promise<StatusResult> {
  const { user, admin, head } = deps;
  if (!Number.isInteger(jobId) || jobId < 1) return { kind: "gone" };
  try {
    if (!(await eventVisible(user, eventId))) return { kind: "gone" };
    const { data: job, error } = await admin.from("jobs").select(JOB_COLUMNS).eq("id", jobId)
      .in("type", ["build_zip", "build_selection_zip"]).eq("payload->>event_id", eventId).maybeSingle();
    if (error) throw new Error(`job read failed: ${error.message}`);
    if (!job) return { kind: "gone" };
    const selection = Array.isArray((job.payload as { photo_ids?: unknown }).photo_ids);
    // A selection zip belongs to the person who asked, and only they get its link.
    if (selection && (job.payload as { requested_by?: string }).requested_by !== userId) return { kind: "gone" };
    // The event zip served is always the newest job's, so an older one is gone (a rebuild replaced it).
    if (!selection && (await latestEventZip(admin, eventId))?.id !== job.id) return { kind: "gone" };
    const key = selection ? selectionKey(eventId, job.id) : `events/${eventId}/zips/${job.id}.zip`;
    const view = jobView(job, job.status === "done" && (await head(key)) !== null, deps.now ?? Date.now());
    return view === "ready" ? { kind: "ready", url: zipUrl(eventId, selection ? job.id : undefined) } : { kind: view };
  } catch (e) {
    console.error("download status failed", e);
    return { kind: "failed" };
  }
}
