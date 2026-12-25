// The only S3 client in web (ADR-0006, ADR-0011): Cloudflare R2 in production, Supabase local storage in dev.
// Same env vars as worker/app/storage.py. Server-only, like supabase-server.ts.
import "server-only";
if (typeof window !== "undefined") throw new Error("storage.ts must not be imported in the browser");
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const PUT_EXPIRES_SECONDS = 10 * 60;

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
