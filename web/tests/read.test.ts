import { describe, expect, it } from "vitest";
import { readListOrThrow, readOrThrow } from "../lib/read";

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
