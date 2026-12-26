import { describe, expect, it } from "vitest";
import { AUTH_ERRORS, friendlyAuthError } from "../lib/auth-errors";

describe("friendlyAuthError", () => {
  it.each([
    ["rate limit code", { code: "over_email_send_rate_limit", message: "x" }, AUTH_ERRORS.rateLimit],
    ["rate limit message", new Error("email rate limit exceeded"), AUTH_ERRORS.rateLimit],
    ["expired code", { code: "otp_expired", message: "x" }, AUTH_ERRORS.badCode],
    ["invalid token message", new Error("Token has expired or is invalid"), AUTH_ERRORS.badCode],
    ["fetch failure", new TypeError("Failed to fetch"), AUTH_ERRORS.network],
    ["retryable fetch error", { name: "AuthRetryableFetchError", message: "x" }, AUTH_ERRORS.network],
    ["anything else", new Error("database exploded: secret details"), AUTH_ERRORS.other],
    ["non-error", undefined, AUTH_ERRORS.other],
  ])("%s", (_n, err, want) => expect(friendlyAuthError(err)).toBe(want));

  it("never shows the raw message", () => {
    expect(friendlyAuthError(new Error("JWT secret abc"))).not.toContain("JWT");
  });
});
