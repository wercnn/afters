import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

// The local S3 bucket is a Supabase storage bucket and is otherwise only created by the worker's setup,
// which can run after e2e. Creating it again is harmless (the error is ignored).
test.beforeAll(async () => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
});

// Minimal PNG encoder (solid colour, 8x8 RGB) so tests need no image files.
function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(r: number, g: number, b: number) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([r, g, b]).flat())]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array(8).fill(row)))), chunk("IEND", Buffer.alloc(0)),
  ]);
}
const file = (name: string, buf: Buffer, mimeType = "image/png") => ({ name, mimeType, buffer: buf });

test("uploads originals, skips duplicates, queues one job per photo, rejects video, accepts typeless HEIC", async ({ page }) => {
  await signIn(page, `e2e-upload-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await page.getByLabel("What should friends call you?").fill("Uma");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await page.getByLabel("Title").fill(`Upload night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-20");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;

  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // Always leave the shared seed group as we found it (the pgTAP suite counts its photos); jobs don't cascade.
  try {
    const a = png(255, 0, 0), b = png(0, 255, 0), c = png(0, 0, 255);
    const input = page.getByLabel("Choose photos");
    await input.setInputFiles([file("a.png", a), file("b.png", b), file("c.png", c)]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(3);

    await input.setInputFiles([file("a-copy.png", a)]);
    await expect(page.getByText("Skipped (already in this event)")).toHaveCount(1);

    const { data: photos } = await admin.from("photos").select("id, status").eq("event_id", eventId);
    expect(photos).toHaveLength(3);
    // The worker runs during e2e, so a photo may already be ready.
    expect(photos!.every((p) => ["processing", "ready"].includes(p.status))).toBe(true);
    const ids: string[] = photos!.map((p) => p.id).sort();
    const { data: jobs } = await admin.from("jobs").select("payload, status").eq("type", "process_photo")
      .in("payload->>photo_id", ids);
    expect(jobs).toHaveLength(3);
    expect(jobs!.every((j) => ["queued", "running", "done"].includes(j.status))).toBe(true);
    expect(jobs!.map((j) => j.payload.photo_id).sort()).toEqual(ids);

    await input.setInputFiles([file("clip.mp4", Buffer.from("not a real video"), "video/mp4")]);
    await expect(page.getByText("Videos aren't supported")).toBeVisible();

    // iPhone HEIC often arrives with an empty MIME type; the .heic name is enough.
    await input.setInputFiles([file("IMG_0001.HEIC", png(9, 9, 9), "")]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(4); // the list keeps earlier uploads
    const { data: all } = await admin.from("photos").select("id, mime_type, storage_key").eq("event_id", eventId);
    expect(all).toHaveLength(4);
    const heic = all!.find((p) => !ids.includes(p.id))!;
    expect(heic.storage_key).toMatch(/\.heic$/);
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const all = (left ?? []).map((p) => p.id);
    if (all.length) await admin.from("jobs").delete().in("payload->>photo_id", all);
    await admin.from("events").delete().eq("id", eventId);
    // Remove every storage object under events/<id>/ (originals, thumbs, zips). Not paginated: tests hold a handful.
    const s3c = new S3Client({
      endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });
    const Bucket = process.env.S3_BUCKET!;
    const listed = await s3c.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
    const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (Objects.length) await s3c.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
  }
});

test("hardening: bad UUID, oversized file, storage_key clash", async ({ page }) => {
  await signIn(page, `e2e-harden-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await page.getByLabel("What should friends call you?").fill("Hana");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Join The Regulars" }).click();

  await page.getByLabel("Title").fill(`Harden night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-21");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  try {
    const bad = await page.request.post("/api/uploads/prepare", { data: { eventId: "not-a-uuid", files: [] } });
    expect(bad.status()).toBe(400);

    // Oversized: rejected in the UI, and no prepare request is made.
    let prepared = 0;
    page.on("request", (r) => { if (r.url().includes("/api/uploads/prepare")) prepared++; });
    const huge = join(tmpdir(), `huge-${Date.now()}.png`);
    writeFileSync(huge, Buffer.alloc(51 * 1024 * 1024));
    try { await page.getByLabel("Choose photos").setInputFiles(huge); } finally { rmSync(huge, { force: true }); }
    await expect(page.getByText(/Too large \(max 50 MB\)/)).toBeVisible();
    expect(prepared).toBe(0);

    // Same storage_key, different sha256: the second complete is a conflict, not "skipped".
    const buf = png(1, 2, 3);
    const desc = { name: "k.png", type: "image/png", bytes: buf.length };
    const sha1 = "1".repeat(64), sha2 = "2".repeat(64);
    const prep = await page.request.post("/api/uploads/prepare", { data: { eventId, files: [{ ...desc, sha256: sha1 }] } });
    const { key, url } = (await prep.json()).results[0];
    const put = await page.request.put(url, { data: buf, headers: { "Content-Type": "image/png" } });
    expect(put.ok()).toBe(true);
    const first = await page.request.post("/api/uploads/complete", { data: { ...desc, eventId, key, sha256: sha1 } });
    expect((await first.json()).status).toBe("done");
    const second = await page.request.post("/api/uploads/complete", { data: { ...desc, eventId, key, sha256: sha2 } });
    expect(second.status()).toBe(409);
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("events").delete().eq("id", eventId);
    // Remove every storage object under events/<id>/ (originals, thumbs, zips). Not paginated: tests hold a handful.
    const s3c = new S3Client({
      endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });
    const Bucket = process.env.S3_BUCKET!;
    const listed = await s3c.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
    const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (Objects.length) await s3c.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
  }
});
