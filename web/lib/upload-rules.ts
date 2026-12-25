// Upload rules shared by the prepare and complete routes (ADR-0014). Pure functions, no I/O.
export const MAX_BYTES = 50 * 1024 * 1024;

export type FileDesc = { name: string; type: string; bytes: number; sha256: string };

const HEIC_NAME = /\.(heic|heif)$/i;
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "image/heic": "heic", "image/heif": "heif", "image/avif": "avif", "image/tiff": "tiff",
};
const KNOWN_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "avif", "tif", "tiff"]);

/** True if the value has the right field types (says nothing about the values). */
export function isFileDesc(f: unknown): f is FileDesc {
  if (typeof f !== "object" || f === null) return false;
  const o = f as Record<string, unknown>;
  return typeof o.name === "string" && typeof o.type === "string" && typeof o.bytes === "number" && typeof o.sha256 === "string";
}

/** Checks an untrusted file description. Never throws; returns a user-facing reason on rejection. */
export function validateFile(f: unknown): { ok: true; file: FileDesc; contentType: string } | { ok: false; reason: string } {
  if (!isFileDesc(f)) return { ok: false, reason: "Bad file description." };
  const { name, type, bytes, sha256 } = f;
  if (type.startsWith("video/")) return { ok: false, reason: "Videos aren't supported. Upload photos only." };
  // Own keys only: `in` / indexing would also match inherited names like "constructor" (PR #12 review).
  const isImage = Object.hasOwn(EXT_BY_MIME, type.toLowerCase());
  if (!isImage && !(type === "" && HEIC_NAME.test(name))) return { ok: false, reason: "Only photos can be uploaded." };
  if (!Number.isInteger(bytes) || bytes <= 0) return { ok: false, reason: "This file is empty." };
  if (bytes > MAX_BYTES) return { ok: false, reason: `Too large (max ${MAX_BYTES / 1024 / 1024} MB).` };
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { ok: false, reason: "Bad checksum." };
  return { ok: true, file: { name, type, bytes, sha256 }, contentType: isImage ? type : "image/heic" };
}

/** Storage-key extension: from the MIME type if known, else a known image extension in the name, else jpg. */
export function extensionFor(contentType: string, name: string): string {
  const mime = contentType.toLowerCase();
  const fromMime = Object.hasOwn(EXT_BY_MIME, mime) ? EXT_BY_MIME[mime] : undefined;
  if (fromMime) return fromMime;
  const fromName = /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1].toLowerCase();
  return fromName && KNOWN_EXTS.has(fromName) ? fromName : "jpg";
}
