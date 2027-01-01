import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { IPHONE, IPHONE_UA, finishProfile, joinRegulars, SEED_GROUP_ID, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

// Minimal PNG encoder (solid colour, 8x8 RGB), as in grid.spec.ts.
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

test("viewer: position, arrows and keys, Escape returns focus, Keep it cancels a delete", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-viewer-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Vee");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Viewer night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-24");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;

  try {
    await page.getByLabel("Choose photos").setInputFiles([
      { name: "v1.png", mimeType: "image/png", buffer: png(200, 20, 20) },
      { name: "v2.png", mimeType: "image/png", buffer: png(20, 200, 20) },
      { name: "v3.png", mimeType: "image/png", buffer: png(20, 20, 200) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(3);
    await page.reload();
    const tiles = page.getByRole("button", { name: /, by Vee$/ });
    await expect(tiles).toHaveCount(3, { timeout: 60_000 });

    const firstTile = tiles.first();
    await firstTile.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    if (process.env.UPDATE_SCREENSHOTS === "1") {
      await page.screenshot({ path: "../docs/screenshots/viewer-desktop-1280.png" });
      // An iPhone (same session), not a desktop Chrome at phone width.
      const phone = await (await browser.newContext({ ...IPHONE, storageState: await page.context().storageState() })).newPage();
      await phone.goto(page.url());
      await phone.getByRole("button", { name: /, by Vee$/ }).first().click();
      await phone.screenshot({ path: "../docs/screenshots/viewer-mobile-390.png" });
    }
    await expect(dialog.getByText("Uploaded by you")).toBeVisible();
    const name = async () => dialog.getByRole("img").getAttribute("alt");
    const first = await name();

    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByText("2 of 3")).toBeVisible();
    const second = await name();
    expect(second).not.toBe(first);
    await page.keyboard.press("ArrowLeft");
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    expect(await name()).toBe(first);

    await dialog.getByRole("button", { name: "Next photo" }).click();
    await expect(dialog.getByText("2 of 3")).toBeVisible();
    await dialog.getByRole("button", { name: "Previous photo" }).click();
    await expect(dialog.getByText("1 of 3")).toBeVisible();

    // Keep it: back to "Delete photo", nothing deleted.
    await dialog.getByRole("button", { name: "Delete photo" }).click();
    await expect(dialog.getByRole("button", { name: "Really delete?" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Really delete?" })).toBeFocused();   // focus follows the tap
    await dialog.getByRole("button", { name: "Keep it" }).click();
    await expect(dialog.getByRole("button", { name: "Delete photo" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Delete photo" })).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Really delete?" })).toBeHidden();
    expect((await admin.from("photos").select("id").eq("event_id", eventId)).data).toHaveLength(3);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(firstTile).toBeFocused();

    // A confirmed delete removes the photo's own tile, so focus can't go back to it: it lands on the first
    // remaining tile, never on the page.
    await firstTile.click();
    await dialog.getByRole("button", { name: "Delete photo" }).click();
    await dialog.getByRole("button", { name: "Really delete?" }).click();
    await expect(dialog).toBeHidden();
    await expect(tiles).toHaveCount(2);
    await expect(tiles.first()).toBeFocused();
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("events").delete().eq("id", eventId);
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });
    const Bucket = process.env.S3_BUCKET!;
    const listed = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
    const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (Objects.length) await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
  }
});

// Bugs 4 and 5 (1.8i): Back closes the viewer, and a horizontal swipe moves between photos.
test("viewer: Back closes it, Close then Back leaves the page, swipe moves between photos", async ({ browser }) => {
  test.setTimeout(150_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  const context = await browser.newContext(IPHONE);
  const page = await context.newPage();
  let eventId = "";
  try {
    await signIn(page, `e2e-viewer-back-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Bea");
    await joinRegulars(page);
    await page.getByLabel("Title").fill(`Back night ${Date.now()}`);
    await page.getByLabel("Date").fill("2026-12-23");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    eventId = page.url().split("/").pop()!;
    await page.getByLabel("Choose photos").setInputFiles([
      { name: "b1.png", mimeType: "image/png", buffer: png(200, 20, 20) },
      { name: "b2.png", mimeType: "image/png", buffer: png(20, 200, 20) },
      { name: "b3.png", mimeType: "image/png", buffer: png(20, 20, 200) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(3);
    // The phone upload panel owns a history entry while open (shared full-screen helper): close it before the reload.
    await page.getByRole("button", { name: "Close" }).click();
    await page.reload();
    const tiles = page.getByRole("button", { name: /, by Bea$/ });
    await expect(tiles).toHaveCount(3, { timeout: 60_000 });
    const dialog = page.getByRole("dialog");
    const eventUrl = new RegExp(`/events/${eventId}$`);

    // Back closes the viewer and stays on the event page; focus returns to the tile.
    await tiles.first().click();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(eventUrl);
    await expect(tiles.first()).toBeFocused();

    // Swiping between photos adds no history entries: one Back still just closes the viewer.
    await tiles.first().click();
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    const swipe = async (dx: number, dy = 0) => {
      await dialog.getByRole("img").evaluate((img, [dx, dy]) => {
        const fire = (type: string, x: number, y: number) => img.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y,
        }));
        fire("pointerdown", 200, 300); fire("pointermove", 200 + dx / 2, 300 + dy / 2); fire("pointerup", 200 + dx, 300 + dy);
      }, [dx, dy]);
    };
    await swipe(4);
    await swipe(-40);
    await swipe(-30, 120);
    await expect(dialog.getByText("1 of 3")).toBeVisible();   // taps, short and mostly vertical moves do nothing
    await swipe(-120);
    await expect(dialog.getByText("2 of 3")).toBeVisible();
    await swipe(120);
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    await swipe(120);                                          // before the first: stays
    await expect(dialog.getByText("1 of 3")).toBeVisible();
    await swipe(-120); await swipe(-120);
    await expect(dialog.getByText("3 of 3")).toBeVisible();
    await swipe(-120);                                         // after the last: stays
    await expect(dialog.getByText("3 of 3")).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(eventUrl);

    // Closing with the button leaves no extra entry: one Back goes to the previous page (the group page).
    await tiles.first().click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(eventUrl);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/groups/${SEED_GROUP_ID}$`));
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("events").delete().eq("id", eventId);
    await context.close();
  }
});

// 1.8i shared full-screen helper: a second close while the first is still going back is ignored (PR #63
// review note), and Tab stays inside the open viewer (bug-bash bug 8).
test("viewer: a double Close or double Escape stays on the event page, and Tab stays inside", async ({ page }) => {
  test.setTimeout(150_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  let eventId = "";
  try {
    await signIn(page, `e2e-viewer-trap-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Tess");
    await joinRegulars(page);
    await page.getByLabel("Title").fill(`Trap night ${Date.now()}`);
    await page.getByLabel("Date").fill("2026-12-22");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    eventId = page.url().split("/").pop()!;
    await page.getByLabel("Choose photos").setInputFiles([
      { name: "t1.png", mimeType: "image/png", buffer: png(200, 20, 20) },
      { name: "t2.png", mimeType: "image/png", buffer: png(20, 200, 20) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.reload();
    const tiles = page.getByRole("button", { name: /, by Tess$/ });
    await expect(tiles).toHaveCount(2, { timeout: 60_000 });
    const dialog = page.getByRole("dialog");
    const eventUrl = new RegExp(`/events/${eventId}$`);

    await tiles.first().click();
    await expect(dialog).toBeVisible();
    // Two Close taps in the same instant: the second must not go back a second time.
    await dialog.getByRole("button", { name: "Close" }).evaluate((b: HTMLElement) => { b.click(); b.click(); });
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(eventUrl);

    // Same for Escape pressed twice quickly.
    await tiles.first().click();
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(eventUrl);

    // Reopen: Tab and Shift+Tab never leave the viewer.
    await tiles.first().click();
    await expect(dialog).toBeVisible();
    const inside = () => page.evaluate(() => document.querySelector('[role="dialog"]')!.contains(document.activeElement));
    for (let i = 0; i < 10; i++) { await page.keyboard.press("Tab"); expect(await inside()).toBe(true); }
    for (let i = 0; i < 10; i++) { await page.keyboard.press("Shift+Tab"); expect(await inside()).toBe(true); }
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("events").delete().eq("id", eventId);
  }
});

test("viewer: a phone held sideways shows the photo across most of the screen, controls on top", async ({ browser }) => {
  test.setTimeout(150_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, userAgent: IPHONE_UA });
  const page = await ctx.newPage();
  await signIn(page, `e2e-viewer-land-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Lan");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Sideways night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-24");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  try {
    await page.getByLabel("Choose photos").setInputFiles([
      { name: "l1.png", mimeType: "image/png", buffer: png(200, 20, 20) },
      { name: "l2.png", mimeType: "image/png", buffer: png(20, 200, 20) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.reload();
    const tiles = page.getByRole("button", { name: /, by Lan$/ });
    await expect(tiles).toHaveCount(2, { timeout: 60_000 });
    await tiles.first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // The photo's area takes most of the 390 px height (before: the bars left it about a third).
    const img = await dialog.getByRole("img").boundingBox();
    expect(img!.height).toBeGreaterThan(390 * 0.85);
    // Close, the arrow and Save to phone (a phone's download, 1.6lf) are still there and tappable.
    await expect(dialog.getByRole("button", { name: "Close" })).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "Save to phone" })).toBeInViewport();
    await dialog.getByRole("button", { name: "Next photo" }).click({ trial: true });
  } finally {
    await ctx.close();
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });
    const listed = await s3.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET!, Prefix: `events/${eventId}/` }));
    const keys = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (keys.length) await s3.send(new DeleteObjectsCommand({ Bucket: process.env.S3_BUCKET!, Delete: { Objects: keys } }));
    await admin.from("events").delete().eq("id", eventId);
  }
});
