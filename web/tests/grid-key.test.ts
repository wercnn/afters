import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { gridKeyFor, THUMB_CACHE_CONTROL } = await import("../lib/storage");

describe("gridKeyFor (1.8q)", () => {
  it("puts the grid version next to the thumbnail", () => {
    expect(gridKeyFor("events/e1/thumbs/p1.webp")).toBe("events/e1/grid/p1.webp");
  });
  it("refuses any other layout, so it never points outside the event's grid folder", () => {
    for (const k of ["events/e1/originals/p1.jpg", "events/e1/thumbs/a/b.webp", "x/e1/thumbs/p1.webp", "events/e1/thumbs/p1.jpg", ""]) {
      expect(gridKeyFor(k)).toBeNull();
    }
  });
  it("lets only this browser cache a thumbnail, and never longer than its link lives", () => {
    expect(THUMB_CACHE_CONTROL).toBe("private, max-age=3600, immutable");
  });
});
