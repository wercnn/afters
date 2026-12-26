import { describe, expect, it } from "vitest";
import {
  byParam, chunk, eventPath, parseBy, parseSelection, SELECTION_KEEP_MS, SELECTION_MAX, SELECTION_READ_CHUNK, selectionJobId,
  selectionKey, selectionState, toggleId,
} from "../lib/selection";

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
    // A ready zip says when it was made (the job's last update), for the "Made 14:05" line.
    expect(selectionState({ ...job("done"), updated_at: "2026-12-26T11:59:00Z" }, true, now)).toMatchObject({ state: "ready", at: "2026-12-26T11:59:00Z" });
    expect(selectionState(job("done"), false, now).state).toBe("empty");
  });
  it("expires after the keep time, whatever the status", () => {
    expect(selectionState(job("done", SELECTION_KEEP_MS + 1), true, now).state).toBe("expired");
  });
  it("keys the zip by event and job", () => {
    expect(selectionKey("e", 7)).toBe("events/e/zips/selections/7.zip");
  });
});

describe("chunk", () => {
  it("splits into slices of at most the size, keeping order", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 100)).toEqual([]);
    const ids = Array.from({ length: SELECTION_MAX }, (_, i) => i);
    expect(chunk(ids, SELECTION_READ_CHUNK)).toHaveLength(5);
  });
});

describe("toggleId", () => {
  it("ticks and unticks", () => {
    expect(toggleId([A], B)).toEqual([A, B]);
    expect(toggleId([A, B], A)).toEqual([B]);
  });
  it("refuses ticking past the cap but still allows unticking", () => {
    const full = Array.from({ length: SELECTION_MAX }, (_, i) => `id${i}`);
    expect(toggleId(full, "extra")).toBe(full);
    expect(toggleId(full, "id0")).toHaveLength(SELECTION_MAX - 1);
  });
});

describe("person filter", () => {
  it("parseBy: me, an uploader, and everything else is Everyone", () => {
    expect(parseBy("me", A, [A, B])).toBe(A);
    expect(parseBy("me", A, [B])).toBeNull(); // no photos of mine here
    expect(parseBy(B.toUpperCase(), A, [A, B])).toBe(B);
    expect(parseBy(A, A, [A, B])).toBe(A);
    expect(parseBy("33333333-3333-3333-3333-333333333333", A, [A, B])).toBeNull(); // not an uploader here
    expect(parseBy("nonsense", A, [A])).toBeNull();
    expect(parseBy("'; drop table photos; --", A, [A])).toBeNull();
    expect(parseBy(undefined, A, [A])).toBeNull();
    expect(parseBy(["me", "me"], A, [A])).toBeNull();
  });
  it("byParam and eventPath keep the filter and extras", () => {
    expect(byParam(null, A)).toBeNull();
    expect(byParam(A, A)).toBe("me");
    expect(byParam(B, A)).toBe(B);
    expect(eventPath("e1", null)).toBe("/events/e1");
    expect(eventPath("e1", "me", { selection: 7 })).toBe("/events/e1?by=me&selection=7");
    expect(eventPath("e1", null, { error: "selection" })).toBe("/events/e1?error=selection");
    expect(selectionJobId(new URLSearchParams(eventPath("e1", "me", { selection: 7 }).split("?")[1]).get("selection"))).toBe(7);
  });
});
