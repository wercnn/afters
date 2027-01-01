import { describe, expect, it } from "vitest";
import { cleanDate, cleanText, DISPLAY_NAME_MAX, EVENT_TITLE_MAX, GROUP_NAME_MAX } from "../lib/edit-rules";

describe("cleanText", () => {
  it("trims", () => expect(cleanText("  Pub night \n", EVENT_TITLE_MAX)).toBe("Pub night"));
  it("refuses empty and whitespace-only", () => {
    for (const v of ["", "   ", "\t\n", "  "]) expect(cleanText(v, EVENT_TITLE_MAX)).toBeNull();
  });
  it("refuses anything that is not a string", () => {
    for (const v of [null, undefined, 5, new File([], "x")]) expect(cleanText(v, EVENT_TITLE_MAX)).toBeNull();
  });
  it("allows exactly the limit and refuses one more (server side, whatever the input's maxLength says)", () => {
    expect(cleanText("a".repeat(80), EVENT_TITLE_MAX)).toHaveLength(80);
    expect(cleanText("a".repeat(81), EVENT_TITLE_MAX)).toBeNull();
    expect(cleanText("a".repeat(60), GROUP_NAME_MAX)).not.toBeNull();
    expect(cleanText("a".repeat(61), GROUP_NAME_MAX)).toBeNull();
    expect(cleanText("a".repeat(40), DISPLAY_NAME_MAX)).not.toBeNull();
    expect(cleanText("a".repeat(41), DISPLAY_NAME_MAX)).toBeNull();
  });
  it("counts characters, not UTF-16 units, like the database", () => {
    expect(cleanText("🎉".repeat(40), DISPLAY_NAME_MAX)).not.toBeNull();
    expect(cleanText("🎉".repeat(41), DISPLAY_NAME_MAX)).toBeNull();
  });
  it("keeps quotes, emoji and non-Latin text as typed", () => {
    for (const v of ["Soirée 🎉 誕生日", `O'Brien's "night"`, "Ольга & Zoë <3"]) expect(cleanText(v, EVENT_TITLE_MAX)).toBe(v);
  });
});

describe("cleanDate", () => {
  it("accepts a real date and refuses the rest", () => {
    expect(cleanDate("2026-11-05")).toBe("2026-11-05");
    for (const v of ["", "2026-02-31", "05/11/2026", "1999-01-01", null, 20261105]) expect(cleanDate(v)).toBeNull();
  });
});
