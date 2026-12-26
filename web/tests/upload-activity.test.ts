import { describe, expect, it, vi } from "vitest";
import { getUploadsInProgress, setUploadsInProgress, subscribeUploads } from "../lib/upload-activity";

describe("upload activity", () => {
  it("notifies subscribers only when the count changes, and stops after unsubscribe", () => {
    const l = vi.fn();
    const off = subscribeUploads(l);
    setUploadsInProgress(2);
    setUploadsInProgress(2);
    expect(l).toHaveBeenCalledTimes(1);
    expect(getUploadsInProgress()).toBe(2);
    setUploadsInProgress(0);
    expect(l).toHaveBeenCalledTimes(2);
    off();
    setUploadsInProgress(1);
    expect(l).toHaveBeenCalledTimes(2);
    setUploadsInProgress(0);
  });
});
