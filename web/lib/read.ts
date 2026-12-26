// Reading for pages: a real database error must reach the error page (app/error.tsx), never look like
// "not found" or "nothing here". Only an invalid id (Postgres 22P02, e.g. a non-uuid in the URL) counts as
// not found. Callers keep `notFound()` for a null result.
type Err = { code?: string; message: string } | null;

export function readOrThrow<D>(res: { data: D; error: Err }, what: string): NonNullable<D> | null {
  if (res.error) {
    if (res.error.code === "22P02") return null;
    throw new Error(`${what} read failed`, { cause: res.error });
  }
  return (res.data ?? null) as NonNullable<D> | null;
}

/** A list read: an invalid id gives an empty list, a real error throws. */
export function readListOrThrow<T>(res: { data: T[] | null; error: Err }, what: string): T[] {
  return readOrThrow(res, what) ?? [];
}

/** For routes that redirect instead of rendering: a real error is "failed" (go back with a message), null or 22P02 is "missing". */
export function readOutcome<D>(res: { data: D; error: Err }, what: string):
  | { kind: "found"; data: NonNullable<D> } | { kind: "missing" } | { kind: "failed"; message: string; cause?: unknown } {
  try {
    const data = readOrThrow(res, what);
    return data === null ? { kind: "missing" } : { kind: "found", data };
  } catch (e) {
    return { kind: "failed", message: (e as Error).message, cause: (e as Error).cause };
  }
}
