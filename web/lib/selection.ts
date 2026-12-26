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
  | { state: "ready"; jobId: number; count: number; at: string };

/** What the page says about a selection job. `stored` is whether its zip exists in storage. */
export function selectionState(
  job: { id: number; status: string; created_at: string; updated_at?: string; payload: unknown },
  stored: boolean,
  now: number,
): SelectionState {
  const ids = (job.payload as { photo_ids?: unknown[] } | null)?.photo_ids;
  const base = { jobId: job.id, count: Array.isArray(ids) ? ids.length : 0 };
  if (now - new Date(job.created_at).getTime() > SELECTION_KEEP_MS) return { ...base, state: "expired" };
  if (job.status === "queued" || job.status === "running") return { ...base, state: "preparing" };
  if (job.status === "failed") return { ...base, state: "failed" };
  // Done but nothing stored: none of the photos qualified, or one was deleted since (that clears zips/).
  return stored ? { ...base, state: "ready", at: job.updated_at ?? job.created_at } : { ...base, state: "empty" };
}

/** Read ids in slices this size: a GET with 500 uuids in `.in()` is a ~18 KB URL, over the gateway limit. */
export const SELECTION_READ_CHUNK = 100;

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Tick or untick `id`. Ticking past `max` is refused (the list is returned unchanged). */
export function toggleId(ids: string[], id: string, max = SELECTION_MAX): string[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return ids.length >= max ? ids : [...ids, id];
}

/**
 * The person filter (1.6h), from `?by=`: "me" or an uploader's uuid. Returns the uploader id to show, or null
 * for Everyone: no param, junk, someone with no photos here, or "me" when the user has none.
 */
export function parseBy(param: string | string[] | undefined | null, userId: string, uploaderIds: string[]): string | null {
  if (typeof param !== "string") return null;
  const id = param === "me" ? userId : param.trim().toLowerCase();
  return UUID.test(id) && uploaderIds.includes(id) ? id : null;
}

/** The URL query for a filter: `?by=me` for the user's own, `?by=<uuid>` for someone else, none for Everyone. */
export function byParam(filterId: string | null, userId: string): string | null {
  return filterId === null ? null : filterId === userId ? "me" : filterId;
}

/** `/events/<id>` with the filter and any extra params (e.g. `selection`, `error`) kept. */
export function eventPath(eventId: string, by: string | null, extra: Record<string, string | number> = {}): string {
  const q = new URLSearchParams();
  if (by) q.set("by", by);
  for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
  const s = q.toString();
  return `/events/${eventId}${s ? `?${s}` : ""}`;
}
