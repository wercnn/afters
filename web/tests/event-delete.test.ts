import { describe, expect, it } from "vitest";
import { namesMatch } from "../lib/event-delete";
import { isEventPrefix, isZipPrefix } from "../lib/upload-rules";

const E = "11111111-2222-3333-4444-555555555555";

describe("namesMatch", () => {
  it("needs the exact title, ignoring outer spaces", () => {
    expect(namesMatch("Pub night", "Pub night")).toBe(true);
    expect(namesMatch("  Pub night \n", "Pub night")).toBe(true);
    expect(namesMatch("pub night", "Pub night")).toBe(false);
    expect(namesMatch("Pub  night", "Pub night")).toBe(false);
    expect(namesMatch("Pub", "Pub night")).toBe(false);
  });
  it("handles emoji, quotes and non-Latin text, and the two Unicode forms of an accent", () => {
    expect(namesMatch("Soirée 🎉 誕生日 \"x\"", "Soirée 🎉 誕生日 \"x\"")).toBe(true);
    expect(namesMatch("Soirée", "Soirée")).toBe(true);
  });
  it("refuses empty, whitespace and non-strings", () => {
    for (const bad of ["", "   ", null, undefined, 3, ["Pub night"]]) expect(namesMatch(bad, "Pub night")).toBe(false);
    expect(namesMatch("", "")).toBe(false);
  });
});

describe("isEventPrefix", () => {
  it("allows only a whole event folder", () => {
    expect(isEventPrefix(`events/${E}/`)).toBe(true);
    for (const bad of ["events/", "", `events/${E}`, `events/${E}/originals/`, `events/${E}/../`, "events/not-a-uuid/", `x/events/${E}/`])
      expect(isEventPrefix(bad)).toBe(false);
  });
  it("keeps the zips guard as it was", () => {
    expect(isZipPrefix(`events/${E}/zips/`)).toBe(true);
    expect(isZipPrefix(`events/${E}/`)).toBe(false);
  });
});
