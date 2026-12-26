import { describe, expect, it } from "vitest";
import { stampDate } from "../lib/stamp";

describe("stampDate", () => {
  it("spells the month in three upper-case letters, for all 12 months", () => {
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    months.forEach((m, i) => {
      expect(stampDate(`2026-${String(i + 1).padStart(2, "0")}-20`).stamp).toBe(`20 ${m} ’26`);
    });
  });
  it("keeps the day's zero-padding (as before) and the two-digit year", () => {
    expect(stampDate("2026-12-05").stamp).toBe("05 DEC ’26");
    expect(stampDate("2031-01-01").stamp).toBe("01 JAN ’31");
  });
  it("keeps the long date for screen readers, without padding", () => {
    expect(stampDate("2026-12-05").long).toBe("5 December 2026");
  });
});
