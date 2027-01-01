import { describe, expect, it } from "vitest";
import { cleanDate, dateRange, cleanText, showCount, trimmedLength, DISPLAY_NAME_MAX, EVENT_TITLE_MAX, GROUP_NAME_MAX } from "../lib/edit-rules";

describe("cleanText", () => {
  it("trims", () => expect(cleanText("  Pub night \n", EVENT_TITLE_MAX)).toBe("Pub night"));
  it("refuses empty and whitespace-only", () => {
    for (const v of ["", "   ", "\t\n", "\u200b\u200d\u2060\ufeff", "\u3000\u200b", "  "]) expect(cleanText(v, EVENT_TITLE_MAX)).toBeNull();
  });
  it("allows exactly the limit and refuses one more (server side, whatever the input's maxLength says)", () => {
    expect(cleanText("a".repeat(80), EVENT_TITLE_MAX)).toHaveLength(80);
    expect(cleanText("a".repeat(81), EVENT_TITLE_MAX)).toBeNull();
  });
  it("group names allow 60 and display names 40 characters", () => {
    expect(cleanText("a".repeat(60), GROUP_NAME_MAX)).not.toBeNull();
    expect(cleanText("a".repeat(61), GROUP_NAME_MAX)).toBeNull();
    expect(cleanText("🎉".repeat(40), DISPLAY_NAME_MAX)).not.toBeNull();
    expect(cleanText("🎉".repeat(41), DISPLAY_NAME_MAX)).toBeNull();
  });
  it("counts characters, not UTF-16 units, like the database", () => {
    expect(cleanText("🎉".repeat(80), EVENT_TITLE_MAX)).not.toBeNull();
    expect(cleanText("🎉".repeat(81), EVENT_TITLE_MAX)).toBeNull();
  });
});

describe("cleanDate", () => {
  it("accepts a real date and refuses the rest", () => {
    expect(cleanDate("2026-11-05")).toBe("2026-11-05");
    for (const v of ["", "2026-02-31", "05/11/2026", "1999-01-01", null, 20261105]) expect(cleanDate(v)).toBeNull();
  });
});

it("dateRange is the range cleanDate accepts", () => {
  const { min, max } = dateRange();
  expect(dateRange(new Date("2027-01-01T12:00:00Z"))).toEqual({ min: "2000-01-01", max: "2028-01-01" });
  expect(cleanDate(min)).toBe(min);
  expect(cleanDate(max)).toBe(max);
  expect(cleanDate(new Date(Date.parse(max) + 864e5).toISOString().slice(0, 10))).toBeNull();
});

describe("the live count", () => {
  it("counts the trimmed text in characters", () => {
    expect(trimmedLength("  abc  ")).toBe(3);
    expect(trimmedLength("🎉🎉")).toBe(2);
    expect(trimmedLength("   ")).toBe(0);
  });
  it("shows only in the last 10 characters", () => {
    expect(showCount(69, 80)).toBe(false);
    expect(showCount(70, 80)).toBe(true);
    expect(showCount(81, 80)).toBe(true);
    expect(showCount(49, 60)).toBe(false);
    expect(showCount(50, 60)).toBe(true);
  });
});
