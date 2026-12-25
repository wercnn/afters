import { describe, expect, it } from "vitest";
import { frameNumbers, newestFirst } from "../lib/frames";

const p = (id: string, createdAt: string) => ({ id, createdAt });

describe("frames", () => {
  const photos = [
    p("b", "2026-01-01T10:05:00Z"),
    p("a", "2026-01-01T10:00:00Z"),
    p("c", "2026-01-01T10:10:00Z"),
  ];

  it("numbers oldest as 1", () => {
    const n = frameNumbers(photos);
    expect([n.get("a"), n.get("b"), n.get("c")]).toEqual([1, 2, 3]);
  });

  it("displays newest first", () => {
    expect(newestFirst(photos).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps existing numbers when a newer photo is added", () => {
    const before = frameNumbers(photos);
    const after = frameNumbers([...photos, p("d", "2026-01-01T11:00:00Z")]);
    for (const [id, num] of before) expect(after.get(id)).toBe(num);
    expect(after.get("d")).toBe(4);
  });

  it("breaks createdAt ties by id", () => {
    const tied = [p("z", "2026-01-01T10:00:00Z"), p("m", "2026-01-01T10:00:00Z")];
    expect(frameNumbers(tied).get("m")).toBe(1);
    expect(frameNumbers([...tied].reverse()).get("m")).toBe(1);
    expect(newestFirst(tied).map((x) => x.id)).toEqual(["z", "m"]);
  });
});
