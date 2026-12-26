// Selection zips (1.6g): a zip of the photos someone ticked, built by the worker's build_selection_zip job.
// Kept apart from "Download all": stored under the event's zips/selections/, keyed by the job, served only to
// the person who asked and only for SELECTION_KEEP_MS (ADR-0018). The worker re-checks every id.

export const SELECTION_MAX = 500;
export const SELECTION_KEEP_MS = 24 * 60 * 60 * 1000; // matches the worker's SELECTION_KEEP_HOURS

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The ticked photo ids from a form: lower-case uuids, deduplicated. null if none or too many. */
export function parseSelection(values: unknown[]): string[] | null {
  const ids = [...new Set(values.filter((v): v is string => typeof v === "string").map((v) => v.trim().toLowerCase()))];
  if (ids.length === 0 || ids.length > SELECTION_MAX || !ids.every((id) => UUID.test(id))) return null;
  return ids;
}

/** `?selection=<job id>` from the URL, or null if it isn't a plain positive integer. */
export function selectionJobId(param: string | string[] | undefined | null): number | null {
  if (typeof param !== "string" || !/^[1-9]\d{0,15}$/.test(param)) return null;
  return Number(param);
}

export const selectionKey = (eventId: string, jobId: number) => `events/${eventId}/zips/selections/${jobId}.zip`;

export type SelectionState =
  | { state: "preparing" | "failed" | "empty" | "expired"; jobId: number; count: number }
  | { state: "ready"; jobId: number; count: number };

/** What the page says about a selection job. `stored` is whether its zip exists in storage. */
export function selectionState(
  job: { id: number; status: string; created_at: string; payload: unknown },
  stored: boolean,
  now: number,
): SelectionState {
  const ids = (job.payload as { photo_ids?: unknown[] } | null)?.photo_ids;
  const base = { jobId: job.id, count: Array.isArray(ids) ? ids.length : 0 };
  if (now - new Date(job.created_at).getTime() > SELECTION_KEEP_MS) return { ...base, state: "expired" };
  if (job.status === "queued" || job.status === "running") return { ...base, state: "preparing" };
  if (job.status === "failed") return { ...base, state: "failed" };
  // Done but nothing stored: none of the photos qualified, or one was deleted since (that clears zips/).
  return { ...base, state: stored ? "ready" : "empty" };
}
