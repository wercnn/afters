// 1.8qc: the grid shows the 400 px thumbnail (events/<e>/grid/<p>.webp) and falls back to the 1000 px one when there
// isn't a small one yet; the viewer keeps the big one; deleting a photo deletes both.
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { expect, test } from "@playwright/test";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
const s3 = () => new S3Client({ endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! } });
const webp = (side: number) => sharp({ create: { width: side, height: side, channels: 3, background: { r: 200, g: 80, b: 60 } } }).webp().toBuffer();
const put = async (key: string, side: number) =>
  s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: await webp(side), ContentType: "image/webp" }));
const exists = (key: string) => s3().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key })).then(() => true, () => false);

test("the grid uses the small thumbnail, falls back to the big one, and a delete removes both", async ({ page }) => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // A fresh stack (CI) has no bucket until something creates it; this test mustn't depend on another having run first.
  await db.storage.createBucket(process.env.S3_BUCKET!);
  const g = await makeGroup(db, `Grid ${Date.now()}`, [["Grid night", "2026-12-22", []]]);
  const eventId = g.eventIds[0];
  const email = `e2e-grid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Viewer");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const me = link!.user!.id;
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const thumb = (id: string) => `events/${eventId}/thumbs/${id}.webp`;
  const grid = (id: string) => `events/${eventId}/grid/${id}.webp`;
  await put(thumb(ids[0]), 1000); await put(grid(ids[0]), 400); // "small": both versions
  await put(thumb(ids[1]), 1000); // "old": no grid version yet
  await db.from("photos").insert(ids.map((id, i) => ({ id, event_id: eventId, uploader_id: me, storage_key: `events/${eventId}/originals/${id}`,
    sha256: `${eventId}-${i}`, status: "ready", thumb_key: thumb(id), original_filename: i === 0 ? "small.jpg" : "old.jpg" })));

  await page.goto(`/events/${eventId}`);
  const small = page.getByRole("img", { name: "small.jpg, by Viewer" });
  const old = page.getByRole("img", { name: "old.jpg, by Viewer" });
  await expect.poll(() => small.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(400);
  expect(await small.getAttribute("src")).toContain(`/grid/${ids[0]}.webp`);
  expect(await small.getAttribute("src")).toContain("response-cache-control=private");
  await expect.poll(() => old.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(1000);
  expect(await old.getAttribute("src")).toContain(`/thumbs/${ids[1]}.webp`);

  // The viewer shows the big one.
  await small.click();
  await expect(page.getByRole("dialog").getByRole("img")).toHaveAttribute("src", new RegExp(`/thumbs/${ids[0]}\\.webp`));

  await page.getByRole("button", { name: "Delete photo" }).click();
  await page.getByRole("button", { name: "Really delete?" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(small).toBeHidden();
  await expect.poll(() => exists(grid(ids[0]))).toBe(false);
  expect(await exists(thumb(ids[0]))).toBe(false);
});
