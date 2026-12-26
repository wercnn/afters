import { describe, expect, it } from "vitest";
import { parseSelection, SELECTION_KEEP_MS, SELECTION_MAX, selectionJobId, selectionKey, selectionState } from "../lib/selection";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

describe("parseSelection", () => {
  it("keeps uuids, lower-cased and deduplicated", () => {
    expect(parseSelection([A, A.toUpperCase(), ` ${B} `])).toEqual([A, B]);
  });
  it("refuses empty, junk, non-strings and too many", () => {
    expect(parseSelection([])).toBeNull();
    expect(parseSelection([A, "not-a-uuid"])).toBeNull();
    expect(parseSelection([A, "'; drop table photos; --"])).toBeNull();
    expect(parseSelection([{}, 3])).toBeNull();
    const many = Array.from({ length: SELECTION_MAX + 1 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    expect(parseSelection(many)).toBeNull();
    expect(parseSelection(many.slice(0, SELECTION_MAX))).toHaveLength(SELECTION_MAX);
  });
});

describe("selectionJobId", () => {
  it("accepts a plain positive integer only", () => {
    expect(selectionJobId("42")).toBe(42);
    for (const bad of [undefined, null, "", "0", "-1", "1.5", "1e3", "abc", "01", ["42"]]) expect(selectionJobId(bad)).toBeNull();
  });
});

describe("selectionState", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const job = (status: string, ageMs = 0) => ({ id: 7, status, created_at: new Date(now - ageMs).toISOString(), payload: { photo_ids: [A, B] } });
  it("follows the job and storage", () => {
    expect(selectionState(job("queued"), false, now)).toEqual({ state: "preparing", jobId: 7, count: 2 });
    expect(selectionState(job("running"), false, now).state).toBe("preparing");
    expect(selectionState(job("failed"), false, now).state).toBe("failed");
    expect(selectionState(job("done"), true, now).state).toBe("ready");
    expect(selectionState(job("done"), false, now).state).toBe("empty");
  });
  it("expires after the keep time, whatever the status", () => {
    expect(selectionState(job("done", SELECTION_KEEP_MS + 1), true, now).state).toBe("expired");
  });
  it("keys the zip by event and job", () => {
    expect(selectionKey("e", 7)).toBe("events/e/zips/selections/7.zip");
  });
});
