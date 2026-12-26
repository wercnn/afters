import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { finishProfile, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

// Minimal PNG encoder (solid colour, 8x8 RGB), as in upload.spec.ts.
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

test("grid shows the thumbnail, downloads the exact original, retries a failed photo", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-grid-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Gus");
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await page.getByLabel("Title").fill(`Grid night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-21");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventUrl = page.url();
  const eventId = eventUrl.split("/").pop()!;

  try {
    const buffer = png(12, 200, 99);
    await page.getByLabel("Choose photos").setInputFiles({ name: "Gus's night.png", mimeType: "image/png", buffer });
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Close", exact: true }).click(); // the upload panel floats over the grid

    const thumb = page.getByRole("img", { name: "Gus's night.png" });
    await expect(thumb).toBeVisible({ timeout: 60_000 });

    await thumb.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("link", { name: "Download original" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("Gus's night.png");
    const bytes = await readFile((await download.path())!);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(createHash("sha256").update(buffer).digest("hex"));
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Retry: force the photo to failed with no jobs, then retry from the UI.
    const { data: photos } = await admin.from("photos").select("id").eq("event_id", eventId);
    const photoId = photos![0].id as string;
    await admin.from("jobs").delete().eq("payload->>photo_id", photoId);
    await admin.from("photos").update({ status: "failed" }).eq("id", photoId);
    await page.reload();
    await expect(page.getByText("Failed", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Retry Gus's night\.png$/ }).click();
    await expect(async () => {
      const { data: jobs } = await admin.from("jobs").select("id").eq("type", "process_photo").eq("payload->>photo_id", photoId);
      expect(jobs).toHaveLength(1);
    }).toPass({ timeout: 10_000 });
    await expect(page.getByRole("img", { name: "Gus's night.png" })).toBeVisible({ timeout: 60_000 });

    // Processing, then stuck: a running job (so the worker leaves it alone) decides "since".
    await admin.from("jobs").delete().eq("payload->>photo_id", photoId);
    await admin.from("photos").update({ status: "processing" }).eq("id", photoId);
    const { data: job } = await admin.from("jobs").insert({
      type: "process_photo", payload: { photo_id: photoId }, status: "running", locked_at: new Date().toISOString(),
    }).select("id").single();
    await page.reload();
    await expect(page.getByText("Processing", { exact: true })).toBeVisible();
    await expect(page.getByText("Taking a while")).toBeHidden();
    await admin.from("jobs").update({ created_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("id", job!.id);
    await page.reload();
    await expect(page.getByText("Taking a while")).toBeVisible();
    const stuck = page.getByRole("button", { name: /^Stuck\? Retry Gus's night\.png$/ });
    await expect(stuck).toBeVisible();
    // Stuck? with a live job does nothing; once that job is finished, it enqueues exactly one new job.
    const photoJobs = async () => {
      const { data } = await admin.from("jobs").select("id").eq("type", "process_photo").eq("payload->>photo_id", photoId);
      return data ?? [];
    };
    await admin.from("jobs").update({ status: "done", locked_at: null }).eq("id", job!.id);
    expect(await photoJobs()).toHaveLength(1);
    await stuck.click();
    // The redirect renders the new job's state straight away; the next refresh is 3 s later.
    await expect(page.getByText("Processing", { exact: true })).toBeVisible();
    await expect(page.getByText("Taking a while")).toBeHidden();
    await expect.poll(async () => (await photoJobs()).length).toBe(2);
    await expect(page.getByRole("img", { name: "Gus's night.png" })).toBeVisible({ timeout: 60_000 });
    await admin.from("jobs").delete().eq("payload->>photo_id", photoId);
    await admin.from("photos").update({ status: "failed" }).eq("id", photoId);

    // Access: signed out goes to sign-in and back to this same link (no lookup, so a stranger learns nothing),
    // a signed-in non-member to the event (which is a 404 page for them).
    // Never JSON, and never a redirect to a storage URL.
    const anon = await browser.newContext();
    const signedOut = await anon.request.get(`/api/photos/${photoId}/download`, { maxRedirects: 0 });
    expect(signedOut.status()).toBe(302);
    expect(new URL(signedOut.headers().location).pathname + new URL(signedOut.headers().location).search)
      .toBe(`/signin?next=${encodeURIComponent(`/api/photos/${photoId}/download`)}`);
    const otherPage = await anon.newPage();
    await signIn(otherPage, `e2e-grid-other-${Date.now()}@example.com`);
    await finishProfile(otherPage, "Nobody");
    await expect(otherPage.getByRole("button", { name: "That’s me" })).toBeHidden();
    const hidden = await anon.request.get(`/api/photos/${photoId}/download`, { maxRedirects: 0 });
    expect(hidden.status()).toBe(302);
    const loc = new URL(hidden.headers().location);
    expect(loc.pathname + loc.search).toBe(`/events/${eventId}?error=download`);
    // Following it, the non-member gets the not-found page: no event, no banner.
    await otherPage.goto(`/events/${eventId}?error=download`);
    await expect(otherPage.getByText("This page could not be found")).toBeVisible();
    await expect(otherPage.getByRole("alert").filter({ hasText: "download" })).toHaveCount(0);
    // A photo that no longer exists has no event to go to: home.
    const gone = await anon.request.get("/api/photos/00000000-0000-0000-0000-000000000000/download", { maxRedirects: 0 });
    expect(gone.status()).toBe(302);
    expect(new URL(gone.headers().location).pathname).toBe("/");
    await anon.close();
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("events").delete().eq("id", eventId);
  }
});

test("frame numbers follow upload order and never shift; newest is shown first; empty event invites the first upload", async ({ page }) => {
  test.setTimeout(150_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-frames-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Fran");
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await page.getByLabel("Title").fill(`Frames night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;

  try {
    await expect(page.getByRole("heading", { name: "Nobody’s developed this one" })).toBeVisible();
    await expect(page.getByText("Upload the first photos and everyone in The Regulars can add theirs.")).toBeVisible();

    const numbers = () => page.locator("[data-frame-number]").evaluateAll((els) => els.map((e) => e.getAttribute("data-frame-number")));
    const names = ["a.png", "b.png", "c.png"];
    const colours: [number, number, number][] = [[200, 20, 20], [20, 200, 20], [20, 20, 200]];
    for (let i = 0; i < 3; i++) {
      await page.getByLabel("Choose photos").setInputFiles({ name: names[i], mimeType: "image/png", buffer: png(...colours[i]) });
      await expect(page.locator('li[data-status="done"]')).toHaveCount(i + 1);
      await expect(page.getByRole("img", { name: names[i] })).toBeVisible({ timeout: 60_000 });
      // Newest first; oldest keeps number 1.
      const expected = Array.from({ length: i + 1 }, (_, k) => String(i + 1 - k));
      await expect.poll(numbers).toEqual(expected);
      await expect(page.getByRole("region", { name: "Photos" }).locator("[data-status]").first().getByRole("img")).toHaveAccessibleName(new RegExp(`^${names[i]},`));
    }
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("events").delete().eq("id", eventId);
  }
});

test("Retry and Download all send a signed-out user to sign in; several failed tiles have distinct Retry names; retry error banner", async ({ page }) => {
  test.setTimeout(150_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  const email = `e2e-grid-out-${Date.now()}@example.com`;

  await signIn(page, email, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Sia");
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await page.getByLabel("Title").fill(`Signed out night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-21");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventUrl = page.url();
  const eventId = eventUrl.split("/").pop()!;
  const signinUrl = new RegExp(`/signin\\?next=%2Fevents%2F${eventId}$`);

  try {
    await page.getByLabel("Choose photos").setInputFiles([
      { name: "a.png", mimeType: "image/png", buffer: png(200, 20, 20) },
      { name: "b.png", mimeType: "image/png", buffer: png(20, 200, 20) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("img", { name: /^a\.png/ })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("img", { name: /^b\.png/ })).toBeVisible({ timeout: 60_000 });

    // Session gone while the page is open: Download all goes to sign-in, not a 404.
    await page.context().clearCookies();
    await page.getByRole("button", { name: "Download all" }).click();
    await expect(page).toHaveURL(signinUrl);
    expect((await admin.from("jobs").select("id").eq("type", "build_zip").eq("payload->>event_id", eventId)).data).toHaveLength(0);

    await signIn(page, email, `/signin?next=/events/${eventId}`);
    await expect(page).toHaveURL(eventUrl);
    const { data: photos } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = photos!.map((p) => p.id as string);
    await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("photos").update({ status: "failed" }).in("id", ids);
    await page.reload();
    // Each failed tile's button names its photo.
    await expect(page.getByRole("button", { name: /^Retry a\.png$/ })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Retry b\.png$/ })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);

    await page.context().clearCookies();
    await page.getByRole("button", { name: /^Retry a\.png$/ }).click();
    await expect(page).toHaveURL(signinUrl);
    expect((await admin.from("jobs").select("id").eq("type", "process_photo").in("payload->>photo_id", ids)).data).toHaveLength(0);

    // The retry failure banner. The action's own failure (a job insert that fails) can't be forced from
    // outside, so this opens the URL it redirects to.
    await signIn(page, email, `/signin?next=/events/${eventId}%3Ferror=retry`);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t retry that photo. Please try again." })).toBeVisible();
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("events").delete().eq("id", eventId);
  }
});
