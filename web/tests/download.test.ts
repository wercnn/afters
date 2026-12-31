import { describe, expect, it } from "vitest";
import { downloadScope, jobView, pendingTooLong, sameSet, zipCurrent, ZIP_STUCK_MS } from "../lib/download";
import { SELECTION_KEEP_MS, SELECTION_MAX } from "../lib/selection";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const T0 = Date.parse("2026-12-30T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

describe("sameSet", () => {
  it("ignores order and duplicates", () => {
    expect(sameSet([A, B], [B, A])).toBe(true);
    expect(sameSet([A, A, B], [B, A])).toBe(true);
  });
  it("tells different sets apart", () => {
    expect(sameSet([A], [A, B])).toBe(false);
    expect(sameSet([A, A], [A, B])).toBe(false);
    expect(sameSet([], [A])).toBe(false);
    expect(sameSet([], [])).toBe(true);
  });
});

describe("zipCurrent", () => {
  const job = { status: "done", created_at: "2026-12-30T10:00:00.000000+00:00" };
  it("is current when done and no ready photo is newer", () => {
    expect(zipCurrent(job, [{ created_at: "2026-12-30T09:00:00.000000+00:00" }])).toBe(true);
    expect(zipCurrent(job, [])).toBe(true);
  });
  it("is stale with a newer photo", () => {
    expect(zipCurrent(job, [{ created_at: "2026-12-30T10:00:00.000001+00:00" }])).toBe(false);
  });
  it("is not current when missing or not done", () => {
    expect(zipCurrent(null, [])).toBe(false);
    expect(zipCurrent({ ...job, status: "running" }, [])).toBe(false);
    expect(zipCurrent({ ...job, status: "failed" }, [])).toBe(false);
  });
});

describe("downloadScope", () => {
  it("accepts all, or a list of uuids (lower-cased, deduplicated)", () => {
    expect(downloadScope("all")).toBe("all");
    expect(downloadScope([A.toUpperCase(), A, B])).toEqual([A, B]);
  });
  it("refuses junk, empty and too many", () => {
    for (const bad of [undefined, null, "", "ALL", 3, {}, [], ["nope"], [A, "'; drop table jobs;--"], [3]]) expect(downloadScope(bad)).toBeNull();
    const many = Array.from({ length: SELECTION_MAX + 1 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    expect(downloadScope(many)).toBeNull();
    expect(downloadScope(many.slice(0, SELECTION_MAX))).toHaveLength(SELECTION_MAX);
  });
});

describe("pendingTooLong", () => {
  const base = { status: "queued", created_at: iso(T0), locked_at: null };
  it("counts from creation, or from when it started running", () => {
    expect(pendingTooLong(base, T0 + ZIP_STUCK_MS)).toBe(false);
    expect(pendingTooLong(base, T0 + ZIP_STUCK_MS + 1)).toBe(true);
    expect(pendingTooLong({ ...base, status: "running", locked_at: iso(T0 + 5 * 60_000) }, T0 + ZIP_STUCK_MS + 1)).toBe(false);
  });
  it("counts a delayed rebuild from when it was due", () => {
    const delayed = { ...base, run_after: iso(T0 + 3_600_000), payload: { after_delete: true } };
    expect(pendingTooLong(delayed, T0 + 3_600_000 + ZIP_STUCK_MS - 1)).toBe(false);
  });
});

describe("jobView", () => {
  const job = (over: object = {}) => ({ id: 1, status: "done", created_at: iso(T0), updated_at: iso(T0), locked_at: null, payload: { event_id: "e" }, ...over });
  const sel = (over: object = {}) => job({ payload: { event_id: "e", photo_ids: [A, B], requested_by: "u" }, ...over });
  it("event zip: preparing, stuck, failed, ready, gone", () => {
    expect(jobView(job({ status: "queued" }), false, T0 + 1000)).toBe("preparing");
    expect(jobView(job({ status: "running", locked_at: iso(T0) }), false, T0 + 1000)).toBe("preparing");
    expect(jobView(job({ status: "queued" }), false, T0 + ZIP_STUCK_MS + 1)).toBe("stuck");
    expect(jobView(job({ status: "failed" }), false, T0 + 1000)).toBe("failed");
    expect(jobView(job(), true, T0 + 1000)).toBe("ready");
    expect(jobView(job(), false, T0 + 1000)).toBe("gone");
  });
  it("an event zip never expires by age", () => {
    expect(jobView(job(), true, T0 + 10 * SELECTION_KEEP_MS)).toBe("ready");
  });
  it("selection zip: ready, gone when empty or expired, preparing, stuck, failed", () => {
    expect(jobView(sel(), true, T0 + 1000)).toBe("ready");
    expect(jobView(sel(), false, T0 + 1000)).toBe("gone");
    expect(jobView(sel(), true, T0 + SELECTION_KEEP_MS + 1)).toBe("gone");
    expect(jobView(sel({ status: "queued" }), false, T0 + 1000)).toBe("preparing");
    expect(jobView(sel({ status: "queued" }), false, T0 + ZIP_STUCK_MS + 1)).toBe("stuck");
    expect(jobView(sel({ status: "failed" }), false, T0 + 1000)).toBe("failed");
  });
});
