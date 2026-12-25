import { describe, expect, it } from "vitest";
import { extensionFor, isFileDesc, MAX_BYTES, validateFile } from "../lib/upload-rules";

const sha = "a".repeat(64);
const f = (o: Record<string, unknown> = {}) => ({ name: "a.jpg", type: "image/jpeg", bytes: 10, sha256: sha, ...o });

describe("validateFile", () => {
  const cases: [string, Record<string, unknown>, boolean, RegExp?][] = [
    ["jpeg", {}, true],
    ["png", { name: "a.png", type: "image/png" }, true],
    ["heic", { name: "a.heic", type: "image/heic" }, true],
    ["empty type with .HEIC name", { name: "IMG.HEIC", type: "" }, true],
    ["empty type with .jpg name", { name: "a.jpg", type: "" }, false, /Only photos/],
    ["video", { name: "a.mp4", type: "video/mp4" }, false, /Videos/],
    ["svg", { name: "a.svg", type: "image/svg+xml" }, false, /Only photos/],
    ["other image/*", { type: "image/x-foo" }, false, /Only photos/],
    ["inherited key constructor", { type: "constructor" }, false, /Only photos/],
    ["inherited key __proto__", { type: "__proto__" }, false, /Only photos/],
    ["0 bytes", { bytes: 0 }, false, /empty/],
    ["MAX_BYTES + 1", { bytes: MAX_BYTES + 1 }, false, /Too large/],
    ["exactly MAX_BYTES", { bytes: MAX_BYTES }, true],
    ["bad sha256", { sha256: "xyz" }, false, /checksum/],
  ];
  it.each(cases)("%s", (_n, o, ok, re) => {
    const r = validateFile(f(o));
    expect(r.ok).toBe(ok);
    if (!r.ok && re) expect(r.reason).toMatch(re);
  });
  it("rejects non-objects", () => expect(validateFile(null).ok).toBe(false));
});

describe("isFileDesc", () => {
  it.each([[{}, false], [f({ type: 5 }), false], [null, false], [f(), true]])("%j", (v, ok) => {
    expect(isFileDesc(v)).toBe(ok);
  });
});

describe("extensionFor", () => {
  it.each([
    ["image/png", "x.html", "png"],
    ["", "IMG.HEIC", "heic"],
    ["image/unknown", "noext", "jpg"],
    ["constructor", "x", "jpg"],
    ["__proto__", "x.png", "png"],
  ])("%s %s -> %s", (t, n, e) => expect(extensionFor(t, n)).toBe(e));
});
