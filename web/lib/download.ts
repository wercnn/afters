// One download button (ADR-0024): the pure rules behind it. No Supabase, no storage: callers pass what they read.
import { parseSelection, selectionState } from "./selection";

// A build_zip job pending longer than this is treated as stuck (worker down or crashed): a new job may be enqueued.
export const ZIP_STUCK_MS = 10 * 60 * 1000;

type Pending = { status: string; created_at: string; locked_at: string | null; run_after?: string; payload?: { after_delete?: boolean } | null };

// Age of a pending job: from when it started running if it is running, else from when it was created or, for a
// rebuild queued by a delete (it can be pushed back again and again), from when it was due, so waiting never counts.
export function pendingTooLong(job: Pending, now = Date.now()) {
  const since = job.status === "running" && job.locked_at ? job.locked_at
    : job.payload?.after_delete && job.run_after && job.run_after > job.created_at ? job.run_after : job.created_at;
  return now - Date.parse(since) > ZIP_STUCK_MS;
}

/** The same photo ids, ignoring order and duplicates. */
export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a), y = new Set(b);
  return x.size === y.size && [...x].every((id) => y.has(id));
}

/** The event zip is current: its job is done and no ready photo was created after the job (as `zipState`'s `newer`). */
export function zipCurrent(job: { status: string; created_at: string } | null | undefined, readyPhotos: { created_at: string }[]): boolean {
  // ISO timestamps from Postgres sort as strings, so this compares exactly.
  return job?.status === "done" && !readyPhotos.some((p) => p.created_at > job.created_at);
}

export type DownloadScope = "all" | string[];

/** "all", or a list of photo ids (lower-case uuids, deduplicated, 1 to SELECTION_MAX). null for anything else. */
export function downloadScope(raw: unknown): DownloadScope | null {
  if (raw === "all") return "all";
  return Array.isArray(raw) ? parseSelection(raw) : null;
}

export type JobView = "preparing" | "stuck" | "failed" | "ready" | "gone";

/**
 * What a zip job means for the button. `stored` is whether its zip exists in storage. Selection zips (payload has
 * photo_ids) also expire after SELECTION_KEEP_MS; "gone" is expired, empty (done, nothing stored) or deleted.
 */
export function jobView(
  job: { id: number; status: string; created_at: string; updated_at?: string; locked_at: string | null; run_after?: string; payload: unknown },
  stored: boolean,
  now: number,
): JobView {
  const payload = job.payload as { photo_ids?: unknown; after_delete?: boolean } | null;
  if (Array.isArray(payload?.photo_ids)) {
    const s = selectionState(job, stored, now).state;
    if (s === "expired" || s === "empty") return "gone";
    if (s === "preparing") return pendingTooLong({ ...job, payload }, now) ? "stuck" : "preparing";
    return s;
  }
  if (job.status === "queued" || job.status === "running") return pendingTooLong({ ...job, payload }, now) ? "stuck" : "preparing";
  if (job.status === "failed") return "failed";
  return stored ? "ready" : "gone";
}
