import { describe, expect, it } from "vitest";
import { APP_NAME } from "../lib/config";

describe("config", () => {
  it("exports a non-empty APP_NAME", () => {
    expect(APP_NAME.length).toBeGreaterThan(0);
  });
});
