// Plain-English sign-in errors. Never shows a raw Supabase message.
export const AUTH_ERRORS = {
  rateLimit: "Too many codes were sent. Wait a few minutes, or use “I already have a code”.",
  badCode: "That code didn’t work. Check it, or send a new code.",
  network: "Couldn’t reach the server. Check your connection and try again.",
  other: "Something went wrong. Please try again.",
  expired: "Your sign-in expired. Enter your email again.",
} as const;

export function friendlyAuthError(error: unknown): string {
  const e = (error ?? {}) as { code?: unknown; message?: unknown; name?: unknown; status?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message : "";
  const lower = message.toLowerCase();
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit" || e.status === 429 || lower.includes("rate limit")) {
    return AUTH_ERRORS.rateLimit;
  }
  if (code === "otp_expired" || lower.includes("token has expired or is invalid") || (lower.includes("invalid") && lower.includes("token"))) {
    return AUTH_ERRORS.badCode;
  }
  if (e.name === "AuthRetryableFetchError" || lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("network request failed") || lower.includes("load failed")) {
    return AUTH_ERRORS.network;
  }
  return AUTH_ERRORS.other;
}
