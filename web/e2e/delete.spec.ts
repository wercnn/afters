import { DeleteObjectsCommand, ListObjectsV2Command, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

// Minimal PNG encoder (solid colour, 8x8 RGB), as in zip.spec.ts.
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


const s3 = () => new S3Client({
  endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
});
async function exists(key: string) {
  try { await s3().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key })); return true; } catch { return false; }
}
async function zipKeys(eventId: string) {
  const res = await s3().send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET!, Prefix: `events/${eventId}/zips/` }));
  return (res.Contents ?? []).map((o) => o.Key!);
}

test("uploader deletes a photo: row, original, thumbnail and zips go; its duplicate returns; others can't delete", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-del-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Dee");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Delete night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-23");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventUrl = page.url();
  const eventId = eventUrl.split("/").pop()!;
  const other = await browser.newContext();

  try {
    await page.getByLabel("Choose photos").setInputFiles([
      { name: "first.png", mimeType: "image/png", buffer: png(200, 30, 30) },
      { name: "second.png", mimeType: "image/png", buffer: png(30, 30, 200) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.reload();
    await expect(page.getByRole("img", { name: "first.png" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("img", { name: "second.png" })).toBeVisible({ timeout: 60_000 });

    const { data: rows } = await admin.from("photos").select("id, original_filename, storage_key, thumb_key, created_at")
      .eq("event_id", eventId).order("created_at");
    const first = rows!.find((r) => r.original_filename === "first.png")!;
    const second = rows!.find((r) => r.original_filename === "second.png")!;
    expect(first.thumb_key).toBeTruthy();
    // Generated 8x8 solid PNGs are "low detail" to the worker, so they never come out as near-duplicates.
    // Put the duplicate state in place directly: "second" is a duplicate of "first" (ADR-0016).
    await admin.from("photos").update({ status: "duplicate", duplicate_of: first.id }).eq("id", second.id);
    await page.reload();
    await expect(page.getByRole("img", { name: "second.png" })).toBeHidden();

    await page.getByRole("button", { name: "Download all" }).click();
    await expect(page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).toBeVisible({ timeout: 90_000 });
    expect((await zipKeys(eventId)).length).toBeGreaterThan(0);

    // A second member sees the photo but no Delete button, and RLS refuses their delete (0 rows).
    // They sign in through the UI; for the RLS check, an admin-generated magic-link OTP gives a real session.
    const otherEmail = `e2e-del-other-${Date.now()}@example.com`;
    const op = await other.newPage();
    await signIn(op, otherEmail, "/signin?next=/join/seedinvite01");
    await finishProfile(op, "Other");
    await joinRegulars(op);
    await expect(op).toHaveURL(/\/groups\//);
    await op.goto(eventUrl);
    await op.getByRole("img", { name: "first.png" }).click();
    await expect(op.getByRole("dialog")).toBeVisible();
    await expect(op.getByRole("link", { name: "Download original" })).toBeVisible();
    await expect(op.getByRole("button", { name: "Delete photo" })).toHaveCount(0);
    const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: otherEmail });
    const user = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
    const { error: authError } = await user.auth.verifyOtp({ email: otherEmail, token: link!.properties!.email_otp, type: "magiclink" });
    expect(authError).toBeNull();
    const { data: denied } = await user.from("photos").delete().eq("id", first.id).select("id");
    expect(denied ?? []).toHaveLength(0);
    expect((await admin.from("photos").select("id").eq("id", first.id)).data).toHaveLength(1);

    // The uploader deletes with the two-step button.
    await page.getByRole("img", { name: "first.png" }).click();
    await page.getByRole("button", { name: "Delete photo" }).click();
    // Slow the server action down so the pending state can be seen: the button must be disabled meanwhile,
    // so a double tap sends one request (a second submit used to land on a 404 once the row was gone).
    await page.route(/\/events\//, async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
      await route.continue().catch(() => {});
    });
    const really = page.getByRole("button", { name: "Really delete?" });
    await really.click();
    await expect(really).toBeDisabled();
    await really.dblclick({ force: true, noWaitAfter: true }).catch(() => {});
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page).toHaveURL(eventUrl);
    await expect(page.getByRole("heading", { name: /Delete night/ })).toBeVisible();
    // The former duplicate is ready and visible; the deleted photo is gone.
    await expect(page.getByRole("img", { name: "second.png" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("img", { name: "first.png" })).toBeHidden();

    expect((await admin.from("photos").select("id").eq("id", first.id)).data).toHaveLength(0);
    const { data: later } = await admin.from("photos").select("status, duplicate_of").eq("id", second.id).single();
    expect(later).toEqual({ status: "ready", duplicate_of: null });
    await expect.poll(() => exists(first.storage_key)).toBe(false);
    expect(await exists(first.thumb_key!)).toBe(false);
    expect(await zipKeys(eventId)).toEqual([]);
    expect(await exists(second.storage_key)).toBe(true);

    // Race: a build_zip was running when a photo is deleted. A fake running job stands in for it.
    const { data: fake } = await admin.from("jobs").insert({ type: "build_zip", status: "running", payload: { event_id: eventId } })
      .select("id").single();
    await page.getByRole("img", { name: "second.png" }).click();
    await page.getByRole("button", { name: "Delete photo" }).click();
    await page.getByRole("button", { name: "Really delete?" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("img", { name: "second.png" })).toBeHidden();
    // A fresh build_zip was enqueued after the in-flight one. The real worker may already have run it (any
    // status is fine): either way the stale zip is never served, because the newest job isn't a done job with a
    // zip (the event has no photos left, so the rebuild publishes none).
    const { data: fresh } = await admin.from("jobs").select("id")
      .eq("type", "build_zip").eq("payload->>event_id", eventId).gt("id", fake!.id);
    expect(fresh).toHaveLength(1);
    const res = await page.request.get(`/api/events/${eventId}/zip`, { maxRedirects: 0 });
    // Nothing is served: back to the event with the banner, not JSON.
    expect(res.status()).toBe(302);
    const loc = new URL(res.headers().location);
    expect(loc.pathname + loc.search).toBe(`/events/${eventId}?error=download`);
    await page.goto(`/events/${eventId}?error=download`);
    await expect(page.getByRole("alert").filter({ hasText: "That download isn’t available any more. Try again, or reload the page." })).toBeVisible();
  } finally {
    await other.close();
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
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

test("deleting a photo that is already gone lands on the event page; ?error=delete shows a message", async ({ page }) => {
  test.setTimeout(120_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  await signIn(page, `e2e-del-gone-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Gil");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Gone night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-23");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventUrl = page.url();
  const eventId = eventUrl.split("/").pop()!;
  try {
    await page.getByLabel("Choose photos").setInputFiles([{ name: "gone.png", mimeType: "image/png", buffer: png(90, 90, 200) }]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("img", { name: /^gone\.png/ }).click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Delete photo" }).click();
    // Someone else (here: the service role) deletes it while the viewer is open.
    await admin.from("photos").delete().eq("event_id", eventId);
    await page.getByRole("button", { name: "Really delete?" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page).toHaveURL(eventUrl);
    await expect(page.getByText("Page not found")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /Gone night/ })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t delete that photo" })).toHaveCount(0);

    // A real delete failure can't be forced from outside (RLS refusals return 0 rows, not an error), so this
    // opens the URL the action redirects to.
    await page.goto(`${eventUrl}?error=delete`);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t delete that photo. Please try again." })).toBeVisible();
  } finally {
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("events").delete().eq("id", eventId);
    const s3c = s3();
    const Bucket = process.env.S3_BUCKET!;
    const listed = await s3c.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
    const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (Objects.length) await s3c.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
  }
});

// 1.6k: a delete queues ONE delayed rebuild only if a zip existed; more deletes push it back (ADR-0018).
test("deleting after a zip existed removes it at once and queues one rebuild about 60 s ahead; later deletes push it back", async ({ page }) => {
  test.setTimeout(300_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  await signIn(page, `e2e-delzip-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Dee");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Delete zip night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-23");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  const names = ["a.png", "b.png", "c.png"];
  const zipJobs = async () => (await admin.from("jobs").select("id, status, run_after, payload")
    .eq("type", "build_zip").eq("payload->>event_id", eventId).order("id")).data ?? [];
  const del = async (name: string) => {
    await page.getByRole("img", { name }).click();
    await page.getByRole("button", { name: "Delete photo" }).click();
    await page.getByRole("button", { name: "Really delete?" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("img", { name })).toBeHidden();
  };

  try {
    await page.getByLabel("Choose photos").setInputFiles(names.map((name, i) => ({ name, mimeType: "image/png", buffer: png(60 * i + 20, 200 - 60 * i, 90) })));
    await expect(page.locator('li[data-status="done"]')).toHaveCount(3);
    await page.reload();
    // CI has one worker for two Playwright workers, so thumbnails can take a while.
    for (const n of names) await expect(page.getByRole("img", { name: n })).toBeVisible({ timeout: 150_000 });

    // No zip before: the delete queues no build.
    await del("a.png");
    expect(await zipJobs()).toHaveLength(0);

    // A zip existed (a done job and its object).
    const { data: done } = await admin.from("jobs").insert({ type: "build_zip", status: "done", payload: { event_id: eventId } }).select("id").single();
    await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/${done!.id}.zip`, Body: Buffer.from("zip") }));
    await del("b.png");
    expect(await zipKeys(eventId)).toEqual([]);
    const afterFirst = (await zipJobs()).filter((j) => j.id !== done!.id);
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].status).toBe("queued");
    const first = Date.parse(afterFirst[0].run_after);
    expect(first).toBeGreaterThan(Date.now() + 30_000);
    expect(first).toBeLessThan(Date.now() + 70_000);
    await expect(page.getByText("Updating the zip after a photo was removed…")).toBeVisible();
    await expect(page.getByRole("button", { name: "Download all" })).toHaveCount(0);

    // A second delete pushes the same job back; no second build.
    await page.waitForTimeout(1_500);
    await del("c.png");
    const afterSecond = (await zipJobs()).filter((j) => j.id !== done!.id);
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0].id).toBe(afterFirst[0].id);
    expect(Date.parse(afterSecond[0].run_after)).toBeGreaterThan(first);
  } finally {
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("events").delete().eq("id", eventId);
    const Bucket = process.env.S3_BUCKET!;
    const listed = await s3().send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
    const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (Objects.length) await s3().send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
  }
});
