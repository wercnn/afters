import { describe, expect, it } from "vitest";
import { classifyUploadError } from "../lib/upload-client";
import { contentDispositionFor, extensionFor, isFileDesc, isUuid, isZipPrefix, isValidDateString, MAX_BYTES, validateFile } from "../lib/upload-rules";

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
  it("strips control characters from the name", () => {
    const r = validateFile(f({ name: "a\n\u0000b\u007f.jpg" }));
    expect(r.ok && r.file.name).toBe("ab.jpg");
  });
  it("caps the name at 255 characters after stripping", () => {
    expect(validateFile(f({ name: `${"a".repeat(251)}.jpg` })).ok).toBe(true);
    const long = validateFile(f({ name: `${"a".repeat(252)}.jpg` }));
    expect(!long.ok && long.reason).toBe("Name too long.");
    expect(validateFile(f({ name: `${"a".repeat(251)}\n\n.jpg` })).ok).toBe(true);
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

describe("isUuid", () => {
  it.each([
    ["a valid v4", "123e4567-e89b-42d3-a456-426614174000", true],
    ["upper case", "123E4567-E89B-42D3-A456-426614174000", true],
    ["not-a-uuid", "not-a-uuid", false],
    ["36 dashes", "-".repeat(36), false],
    ["trailing junk", "123e4567-e89b-42d3-a456-426614174000x", false],
    ["empty", "", false],
    ["non-string", 42, false],
  ])("%s", (_n, v, ok) => expect(isUuid(v)).toBe(ok));
});

describe("isValidDateString", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  it.each([
    ["valid", "2026-02-28", true],
    ["leap day", "2028-02-29", true],
    ["Feb 31", "2026-02-31", false],
    ["month 13", "2026-13-45", false],
    ["text", "abc", false],
    ["empty", "", false],
    ["non-string", null, false],
  ])("%s", (_n, v, ok) => expect(isValidDateString(v, new Date("2027-12-26T12:00:00Z"))).toBe(ok));

  it.each([
    ["1999-12-31", "1999-12-31", false],
    ["2000-01-01", "2000-01-01", true],
    ["year 0001", "0001-01-01", false],
    ["year 9999", "9999-12-31", false],
    ["today + 1 year", "2027-12-26", true],
    ["today + 1 year + 1 day", "2027-12-27", false],
  ])("range: %s", (_n, v, ok) => expect(isValidDateString(v, now)).toBe(ok));
});

describe("client pre-check with a placeholder checksum", () => {
  const pre = (o: Record<string, unknown>) => validateFile(f({ sha256: "0".repeat(64), ...o }));
  it("accepts a normal photo", () => expect(pre({}).ok).toBe(true));
  it("rejects oversized files with the server's message", () => {
    const r = pre({ bytes: MAX_BYTES + 1 });
    expect(!r.ok && r.reason).toMatch(/Too large/);
  });
  it("rejects videos", () => expect(pre({ type: "video/mp4" }).ok).toBe(false));
});

describe("contentDispositionFor", () => {
  it("formats an ASCII name", () =>
    expect(contentDispositionFor("IMG_1.jpg")).toBe(`attachment; filename="IMG_1.jpg"; filename*=UTF-8''IMG_1.jpg`));
  it("sanitises the fallback and percent-encodes UTF-8 for non-ASCII", () => {
    const h = contentDispositionFor("Fotoğraf ü.jpg");
    expect(h).toContain('filename="Foto_raf _.jpg"');
    expect(h).toContain("filename*=UTF-8''Foto%C4%9Fraf%20%C3%BC.jpg");
  });
  it("can't break out of the quoted filename", () => {
    const h = contentDispositionFor('a";b\\c.jpg');
    expect(h).toContain('filename="a__b_c.jpg"');
    expect(h.match(/"/g)).toHaveLength(2);
    expect(h).toContain("filename*=UTF-8''a%22%3Bb%5Cc.jpg");
  });
  it("falls back for an empty name", () =>
    expect(contentDispositionFor("  ")).toBe(`attachment; filename="download"; filename*=UTF-8''download`));
});

describe("isZipPrefix", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  it("accepts an event's zips folder", () => expect(isZipPrefix(`events/${id}/zips/`)).toBe(true));
  it.each([
    ["event root", `events/${id}/`],
    ["originals", `events/${id}/originals/`],
    ["non-uuid event", "events/x/zips/"],
    ["no trailing slash", `events/${id}/zips`],
    ["empty", ""],
    ["parent traversal", "../"],
    ["traversal inside", `events/${id}/zips/../originals/`],
  ])("rejects %s", (_n, prefix) => expect(isZipPrefix(prefix)).toBe(false));
});

describe("classifyUploadError", () => {
  it.each([[401, "signed-out"], [403, "retry"], [503, "retry"], [500, "retry"]])("%i is %s", (status, kind) => {
    expect(classifyUploadError(status)).toBe(kind);
  });
});
