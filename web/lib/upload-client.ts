// Browser-side upload limits and error kinds, kept apart from the component so tests can use them.
// Timeouts are generous: the PUT limit covers a 50 MB original on a slow phone connection (ADR-0014).
export const PUT_TIMEOUT_MS = 5 * 60 * 1000;
export const API_TIMEOUT_MS = 30 * 1000;

export type UploadErrorKind = "signed-out" | "retry";

/** A 401 means the session expired, so Retry can never work; anything else can be retried. */
export function classifyUploadError(status: number): UploadErrorKind {
  return status === 401 ? "signed-out" : "retry";
}

export class UploadError extends Error {
  constructor(message: string, readonly kind: UploadErrorKind = "retry") {
    super(message);
  }
}
