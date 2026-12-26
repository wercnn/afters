// "Delete event" (task 1.6j, ADR-0022): shared by the confirmation form and the server action.

/** The purge job runs this long after the delete: longer than an upload link (10 min) and the stuck-job limit. */
export const PURGE_DELAY_MS = 15 * 60 * 1000;

const norm = (s: string) => s.normalize("NFC").trim();

/** The typed name must be the event's title exactly (case and accents included), ignoring outer spaces. */
export function namesMatch(typed: unknown, title: string): boolean {
  return typeof typed === "string" && norm(typed) !== "" && norm(typed) === norm(title);
}
