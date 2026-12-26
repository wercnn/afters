import { describe, expect, it } from "vitest";
import { hasName, homeState, joinLookup, noGroupState } from "../lib/page-state";

const ok = <T,>(data: T | null) => ({ data, error: null });
const bad = { data: null, error: { message: "boom" } };
const named = ok({ display_name: "Ana" });

describe("homeState", () => {
  it("shows an error when memberships fail, not the no-group screen", () => {
    expect(homeState(bad, named)).toEqual({ kind: "error" });
  });
  it("shows an error when the profile read fails, not a redirect to the name step", () => {
    expect(homeState(ok([{ group_id: "g" }]), bad)).toEqual({ kind: "error" });
  });
  it("asks for a name only on a successful read with an empty or missing name", () => {
    expect(homeState(ok([]), ok({ display_name: null }))).toEqual({ kind: "name" });
    expect(homeState(ok([]), ok({ display_name: "  " }))).toEqual({ kind: "name" });
    expect(homeState(ok([]), ok(null))).toEqual({ kind: "name" });
  });
  it("picks group, list or none by membership count", () => {
    expect(homeState(ok([{ group_id: "g1" }]), named)).toEqual({ kind: "group", groupId: "g1" });
    expect(homeState(ok([{ group_id: "a" }, { group_id: "b" }]), named)).toEqual({ kind: "list" });
    expect(homeState(ok([]), named)).toEqual({ kind: "none" });
  });
});

describe("noGroupState", () => {
  it("separates error, allowed and not allowed", () => {
    expect(noGroupState(bad)).toBe("error");
    expect(noGroupState(ok(true))).toBe("create");
    expect(noGroupState(ok(false))).toBe("invite");
    expect(noGroupState(ok(null))).toBe("invite");
  });
});

describe("joinLookup", () => {
  it("tells an error, a missing code and a found group apart", () => {
    expect(joinLookup(bad)).toEqual({ kind: "error" });
    expect(joinLookup(ok(null))).toEqual({ kind: "missing" });
    expect(joinLookup(ok({ id: "1", name: "x" }))).toEqual({ kind: "found", group: { id: "1", name: "x" } });
  });
});

describe("hasName", () => {
  it("treats blank and spaces-only names as no name, so home, join and sign-in agree", () => {
    expect(hasName(null)).toBe(false);
    expect(hasName("")).toBe(false);
    expect(hasName("   ")).toBe(false);
    expect(hasName(" Eren ")).toBe(true);
  });
});
