import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { IPHONE, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
test.use({ viewport: { width: 390, height: 844 } });

// Minimal PNG encoder (64x64 RGB, colourful gradient so the screenshot shows something).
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
  const n = 64;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: n }, (_, y) => Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: n }, (_, x) => [(r + x * 3) % 256, (g + y * 3) % 256, (b + x + y) % 256]).flat()),
  ])));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

// A phone, by device (1.8w, ADR-0024): a computer's action bar sticks to the top instead of the bottom.
test.describe("on a phone", () => {
  test.use(IPHONE);
  test("390px: no horizontal scroll, uploader names, screenshot", async ({ page }) => {
    test.setTimeout(120_000);
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    await admin.storage.createBucket(process.env.S3_BUCKET!);

    // Wait for the content (not the Suspense "Loading…"), so the width check and screenshots see the real page.
    await page.goto("/signin");
    await expect(page.getByLabel("Email")).toBeVisible();
    expect(await pageWidth(page)).toBeLessThanOrEqual(390);
    if (process.env.UPDATE_SCREENSHOTS === "1") {
      await page.screenshot({ path: "../docs/screenshots/signin-mobile-390.png", fullPage: true });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.screenshot({ path: "../docs/screenshots/signin-desktop-1280.png", fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.goto("/join/seedinvite01");
    await expect(page.getByRole("heading", { name: "Join The Regulars" })).toBeVisible();
    expect(await pageWidth(page)).toBeLessThanOrEqual(390);
    if (process.env.UPDATE_SCREENSHOTS === "1") {
      await page.screenshot({ path: "../docs/screenshots/join-mobile-390.png", fullPage: true });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.screenshot({ path: "../docs/screenshots/join-desktop-1280.png", fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
    }

    await signIn(page, `e2e-mobile-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Mia");
    await joinRegulars(page);
    await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
    expect(await pageWidth(page)).toBeLessThanOrEqual(390);

    await page.getByLabel("Title").fill(`Mobile night ${Date.now()}`);
    await page.getByLabel("Date").fill("2026-12-22");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    const eventId = page.url().split("/").pop()!;

    try {
      await expect(page.locator("header").getByText("No photos yet")).toBeVisible();
      const who = page.getByRole("group", { name: "Photos by" });
      await expect(page.getByRole("button", { name: "+ I was there too" })).toBeVisible();
      await expect(who.getByRole("button", { name: /was there, no photos/ })).toHaveCount(0);

      // One upload: Mia is in the Photos by row without marking, and neither attendance link is offered.
      await page.getByLabel("Choose photos").setInputFiles([{ name: "one.png", mimeType: "image/png", buffer: png(240, 40, 80) }]);
      await expect(page.locator("header").getByText("1 photo from 1 person")).toBeVisible({ timeout: 60_000 });
      await expect(who.getByRole("link", { name: "Mia (you), 1 photo" })).toBeVisible();
      await expect(page.getByRole("button", { name: "+ I was there too" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "I wasn't there" })).toHaveCount(0);

      await page.getByLabel("Choose photos").setInputFiles([
        { name: "two.png", mimeType: "image/png", buffer: png(30, 200, 120) },
        { name: "three.png", mimeType: "image/png", buffer: png(60, 90, 250) },
      ]);
      for (const n of ["one.png", "two.png", "three.png"]) {
        await expect(page.getByRole("img", { name: n })).toBeVisible({ timeout: 60_000 });
      }
      if (process.env.UPDATE_SCREENSHOTS === "1") {
        await page.screenshot({ path: "../docs/screenshots/upload-mobile-390.png" });
      }
      // The upload list is full screen on a phone; close it to reach the page.
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.getByRole("img", { name: /, by Mia$/ })).toHaveCount(3);
      await expect(page.locator("header").getByText("3 photos from 1 person")).toBeVisible();

      // The pinned bar is visible and the last tile isn't hidden behind it.
      const bar = page.getByTestId("event-actions");
      await expect(bar).toBeVisible();
      await expect(bar.getByRole("button", { name: "Upload photos" })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const tile = (await page.getByRole("region", { name: "Photos" }).locator("[data-status]").last().boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(tile.y + tile.height).toBeLessThanOrEqual(barBox.y);
      expect(await pageWidth(page)).toBeLessThanOrEqual(390);

      if (process.env.UPDATE_SCREENSHOTS === "1") {
        await page.screenshot({ path: "../docs/screenshots/event-mobile-390.png", fullPage: true });
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.screenshot({ path: "../docs/screenshots/event-desktop-1280.png", fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
      }

      await page.getByRole("img", { name: "one.png" }).click();
      // Mia is the signed-in uploader, so the viewer says "you".
      await expect(page.getByRole("dialog").getByText("Uploaded by you")).toBeVisible();
      expect(await pageWidth(page)).toBeLessThanOrEqual(390);
      await page.keyboard.press("Escape");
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
});
