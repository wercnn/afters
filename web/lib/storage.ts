// The only S3 client in web (ADR-0006, ADR-0011): Cloudflare R2 in production, Supabase local storage in dev.
// Same env vars as worker/app/storage.py. Server-only, like supabase-server.ts.
import "server-only";
import { contentDispositionFor, isEventPrefix, isZipPrefix } from "./upload-rules";
if (typeof window !== "undefined") throw new Error("storage.ts must not be imported in the browser");
import {
  DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const PUT_EXPIRES_SECONDS = 10 * 60;
// Thumbnail links are signed at the start of the UTC hour and valid for 2 h, so the URL is stable within
// the hour and the browser can cache it (ADR-0017). Download links are signed now and live 60 s.
export const THUMB_EXPIRES_SECONDS = 2 * 60 * 60;
export const DOWNLOAD_EXPIRES_SECONDS = 60;
const HOUR_MS = 60 * 60 * 1000;

function client() {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT!,
    region: process.env.S3_REGION || "auto",
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    },
    forcePathStyle: true,
    // Don't add CRC checksum headers to presigned PUTs; a browser upload wouldn't send them.
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
}

/** Presigned PUT for one object. Content-Type and Content-Length are signed, so the upload must match. */
export function presignPut(key: string, contentType: string, bytes: number): Promise<string> {
  const cmd = new PutObjectCommand({
    Bucket: process.env.S3_BUCKET!, Key: key, ContentType: contentType, ContentLength: bytes,
  });
  return getSignedUrl(client(), cmd, { expiresIn: PUT_EXPIRES_SECONDS });
}

/** Size in bytes of the object, or null if it doesn't exist. */
export async function headObject(key: string): Promise<number | null> {
  try {
    const res = await client().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
    return res.ContentLength ?? 0;
  } catch (e) {
    const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

/** Presigned GET. With downloadName the browser saves the object under that name (attachment). */
export function presignGet(key: string, opts: { expiresIn: number; downloadName?: string; signingDate?: Date; cacheControl?: string }): Promise<string> {
  const disposition = opts.downloadName === undefined ? undefined : contentDispositionFor(opts.downloadName);
  const cmd = new GetObjectCommand({
    Bucket: process.env.S3_BUCKET!, Key: key, ResponseContentDisposition: disposition, ResponseCacheControl: opts.cacheControl,
  });
  return getSignedUrl(client(), cmd, { expiresIn: opts.expiresIn, signingDate: opts.signingDate });
}

// 1.8qc: thumbnails never change once written (a new photo gets a new id), so the browser may keep one. For one hour:
// a link is signed at the start of the hour and lives two, so a copy fetched at any time in its hour is gone before the
// link expires. "private": only this browser, never a shared cache (ADR-0017).
export const THUMB_CACHE_CONTROL = `private, max-age=${HOUR_MS / 1000}, immutable`;

/** Presigned GET for a thumbnail. Same URL for the whole UTC hour (ADR-0017), cached by the browser meanwhile. */
export function presignThumb(key: string): Promise<string> {
  const signingDate = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS);
  return presignGet(key, { expiresIn: THUMB_EXPIRES_SECONDS, signingDate, cacheControl: THUMB_CACHE_CONTROL });
}

/**
 * The 400 px grid thumbnail next to a 1000 px one (1.8q): `events/<e>/thumbs/<p>.webp` → `events/<e>/grid/<p>.webp`,
 * written by the worker since 1.8qb (no column: the key follows from thumb_key). null for any other layout.
 */
export function gridKeyFor(thumbKey: string): string | null {
  return /^events\/[^/]+\/thumbs\/[^/]+\.webp$/.test(thumbKey) ? thumbKey.replace("/thumbs/", "/grid/") : null;
}

/** Delete one object. Deleting a missing key is not an error in S3. */
export async function deleteObject(key: string): Promise<void> {
  await client().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key }));
}

/** Delete every object under an event's zips folder (ADR-0018) or, for a deleted event, its whole folder
 *  `events/<id>/` (ADR-0022). Guarded: any other prefix throws. */
export async function deletePrefix(prefix: string): Promise<void> {
  if (!isZipPrefix(prefix) && !isEventPrefix(prefix)) throw new Error(`deletePrefix refuses prefix ${prefix}`);
  const s3 = client();
  const Bucket = process.env.S3_BUCKET!;
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }));
    const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
    for (let i = 0; i < keys.length; i += 1000) {
      const res = await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.slice(i, i + 1000), Quiet: true } }));
      if (res.Errors?.length) throw new Error(`could not delete ${res.Errors.length} objects under ${prefix}`);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}
