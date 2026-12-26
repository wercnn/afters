// Upload rules shared by the prepare and complete routes (ADR-0014). Pure functions, no I/O.
export const MAX_BYTES = 50 * 1024 * 1024;

export const MAX_NAME_LENGTH = 255;
/** Shown by the upload routes when storage or the database is down; the uploader offers Retry. */
export const STORAGE_BUSY = "Storage is busy. Please retry.";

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
  const { type, bytes, sha256 } = f;
  // Control characters (newlines, NUL, ...) are removed; what is left must fit the cap.
  const name = f.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
  if (name.length > MAX_NAME_LENGTH) return { ok: false, reason: "Name too long." };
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Strict UUID shape check, used on `eventId` in both upload routes. */
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** True only for a real calendar date written YYYY-MM-DD, from 2000 to one year after `now`. Never throws. */
export function isValidDateString(v: unknown, now: Date = new Date()): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  if (d.toISOString().slice(0, 10) !== v) return false; // rejects roll-overs such as 2026-02-31
  const limit = new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate()));
  return v >= "2000-01-01" && d.getTime() <= limit.getTime();
}

/** Content-Disposition for an original download: sanitised ASCII fallback plus RFC 5987 UTF-8 filename*. */
export function contentDispositionFor(name: string): string {
  const base = name.trim() || "download";
  const ascii = base.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%;]/g, "_");
  const encoded = encodeURIComponent(base).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

const ZIPS_PREFIX = /^events\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/zips\/$/i;
/** True only for an event's zips folder, `events/<uuid>/zips/`. The one prefix `deletePrefix` may delete (ADR-0018). */
export function isZipPrefix(prefix: string): boolean {
  return ZIPS_PREFIX.test(prefix);
}

const EVENT_PREFIX = /^events\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/i;
/** True only for a whole event's folder, `events/<uuid>/`, which "Delete event" clears (ADR-0022). */
export function isEventPrefix(prefix: string): boolean {
  return EVENT_PREFIX.test(prefix);
}
