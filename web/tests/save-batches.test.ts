import { describe, expect, it } from "vitest";
import { batchRange, saveBatches } from "../lib/save-batches";

const MB = 1024 * 1024;
const items = (sizes: (number | null)[]) => sizes.map((s, i) => ({ id: String(i), bytes: s === null ? null : s * MB }));

describe("saveBatches (1.6lb)", () => {
  it("fills a batch up to the size cap", () => {
    expect(saveBatches(items([60, 60, 60, 60])).map((b) => b.length)).toEqual([2, 2]);
  });
  it("caps the count too", () => {
    expect(saveBatches(items(Array(65).fill(1))).map((b) => b.length)).toEqual([30, 30, 5]);
  });
  it("gives a photo bigger than the cap a batch of its own", () => {
    expect(saveBatches(items([10, 200, 10])).map((b) => b.length)).toEqual([1, 1, 1]);
  });
  it("counts an unknown size as 8 MB", () => {
    expect(saveBatches(items(Array(20).fill(null))).map((b) => b.length)).toEqual([18, 2]);
  });
  it("keeps the order and handles none", () => {
    expect(saveBatches(items([1, 2, 3])).flat().map((x) => x.id)).toEqual(["0", "1", "2"]);
    expect(saveBatches([])).toEqual([]);
  });
  it("names the range of a batch", () => {
    const b = saveBatches(items(Array(46).fill(7)));
    expect(b.map((x) => x.length)).toEqual([21, 21, 4]);
    expect(batchRange(b, 1)).toEqual([22, 42]);
  });
});
