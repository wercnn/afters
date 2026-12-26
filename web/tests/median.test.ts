import { describe, expect, it } from "vitest";
import { medianIgnoringFirst } from "../lib/median";

describe("medianIgnoringFirst", () => {
  it("ignores the first sample (odd count of the rest)", () => {
    expect(medianIgnoringFirst([9000, 300, 100, 200])).toBe(200);
  });
  it("averages the middle two (even count of the rest)", () => {
    expect(medianIgnoringFirst([9000, 100, 400, 200, 300])).toBe(250);
  });
  it("does not mutate its input and needs two samples", () => {
    const s = [5, 3, 1];
    medianIgnoringFirst(s);
    expect(s).toEqual([5, 3, 1]);
    expect(() => medianIgnoringFirst([1])).toThrow();
  });
});
