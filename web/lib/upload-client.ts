// Browser-side upload limits and error kinds, kept apart from the component so tests can use them.
// The PUT times out only when it stalls: no upload progress for PUT_IDLE_MS. A slow phone connection that
// keeps moving is never cut off, however long a 50 MB original takes (fix PR 3 review).
export const PUT_IDLE_MS = 60 * 1000;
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
