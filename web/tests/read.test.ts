import { describe, expect, it } from "vitest";
import { readListOrThrow, readOrThrow, readOutcome } from "../lib/read";

describe("readOrThrow", () => {
  it("returns the data", () => expect(readOrThrow({ data: { id: 1 }, error: null }, "x")).toEqual({ id: 1 }));
  it("returns null for a real null", () => expect(readOrThrow({ data: null, error: null }, "x")).toBeNull());
  it("treats invalid input (22P02) as not found", () =>
    expect(readOrThrow({ data: null, error: { code: "22P02", message: "invalid input syntax for type uuid" } }, "x")).toBeNull());
  it("throws on any other error, without the raw message", () => {
    expect(() => readOrThrow({ data: null, error: { code: "57014", message: "secret detail" } }, "event")).toThrow("event read failed");
    expect(() => readOrThrow({ data: null, error: { message: "boom" } }, "event")).toThrow(/^event read failed$/);
  });
});

describe("readListOrThrow", () => {
  it("returns the rows", () => expect(readListOrThrow({ data: [1, 2], error: null }, "x")).toEqual([1, 2]));
  it("returns an empty list for null data or 22P02", () => {
    expect(readListOrThrow({ data: null, error: null }, "x")).toEqual([]);
    expect(readListOrThrow({ data: null, error: { code: "22P02", message: "m" } }, "x")).toEqual([]);
  });
  it("throws on a real error instead of an empty list", () =>
    expect(() => readListOrThrow({ data: null, error: { code: "08006", message: "m" } }, "photos")).toThrow("photos read failed"));
});

describe("readOutcome (zip route: error -> back, null or 22P02 -> home)", () => {
  it("found", () => expect(readOutcome({ data: { title: "t" }, error: null }, "event")).toEqual({ kind: "found", data: { title: "t" } }));
  it("a real error is failed, not missing", () =>
    expect(readOutcome({ data: null, error: { code: "57014", message: "timeout" } }, "event")).toEqual({ kind: "failed", message: "event read failed", cause: { code: "57014", message: "timeout" } }));
  it("22P02 is missing", () => expect(readOutcome({ data: null, error: { code: "22P02", message: "m" } }, "event")).toEqual({ kind: "missing" }));
  it("null is missing", () => expect(readOutcome({ data: null, error: null }, "event")).toEqual({ kind: "missing" }));
});
