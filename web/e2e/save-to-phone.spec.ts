// 1.6lb Save to phone (owner picks 27 Dec): on a phone the one-row bar has "+" and "Save N photos to your phone"; the
// originals go to the share sheet in batches of about 150 MB, one tap per batch; where the share sheet can't take files
// they download instead; when done the button says "Saved all N · save again" (remembered on this phone). Computers
// keep the zip.
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
const s3 = () => new S3Client({ endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! } });
const MB = 1024 * 1024;

// A group, the viewer, an event with n ready photos whose originals (small JPEGs) are in storage. `bytes` is what the
// database says each one weighs (it decides the batches).
async function setup(page: Page, n: number, bytes = 2 * MB) {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // A fresh stack (CI) has no bucket until something creates it; an existing one makes this a no-op error.
  await db.storage.createBucket(process.env.S3_BUCKET!);
  const g = await makeGroup(db, `Save ${Date.now()}`, [["Save night", "2026-12-22", []]]);
  const eventId = g.eventIds[0];
  const email = `e2e-save-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Viewer");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const keys: string[] = [];
  for (let i = 0; i < n; i++) {
    const key = `events/${eventId}/originals/${crypto.randomUUID()}.jpg`;
    const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: 40 * i, g: 90, b: 140 } } }).jpeg().toBuffer();
    await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: jpg, ContentType: "image/jpeg" }));
    keys.push(key);
  }
  await db.from("photos").insert(keys.map((key, i) => ({ event_id: eventId, uploader_id: link!.user!.id, storage_key: key, sha256: `${eventId}-${i}`,
    status: "ready", thumb_key: `${key}-thumb`, original_filename: `night-${i + 1}.jpg`, mime_type: "image/jpeg", bytes,
    created_at: new Date(Date.now() - (n - i) * 1000).toISOString() })));
  return { eventId, keys };
}
// A share sheet that records what it was given; `__shareMode` "abort" makes it act like a cancelled sheet.
const stubShare = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as { __shares: { n: number; names: string[]; types: string[] }[]; __shareMode: string };
  w.__shares = []; w.__shareMode = "ok";
  navigator.canShare = () => true;
  navigator.share = async (d?: ShareData) => {
    if (w.__shareMode === "abort") throw new DOMException("cancelled", "AbortError");
    const files = d?.files ?? [];
    w.__shares.push({ n: files.length, names: files.map((f) => f.name), types: files.map((f) => f.type) });
  };
});
const shares = (page: Page) => page.evaluate(() => (window as unknown as { __shares: { n: number; names: string[]; types: string[] }[] }).__shares);

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("one row: + and Save; the photos go to the share sheet and the button says they're saved", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    const up = bar.getByRole("button", { name: "Upload photos" });
    const save = bar.getByRole("button", { name: "Save 3 photos to your phone" });
    await expect(save).toBeVisible();
    // One row, and no zip on a phone.
    const [u, s] = [(await up.boundingBox())!, (await save.boundingBox())!];
    expect(Math.abs(u.y - s.y)).toBeLessThan(2);
    await expect(bar.getByRole("button", { name: /Download all|zip/ })).toHaveCount(0);

    await save.click();
    const now = bar.getByRole("button", { name: "Tap to save 3 photos" });
    await expect(now).toBeVisible();
    await now.click();
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
    expect(await shares(page)).toEqual([{ n: 3, names: ["night-3.jpg", "night-2.jpg", "night-1.jpg"], types: ["image/jpeg", "image/jpeg", "image/jpeg"] }]);
    // Remembered on this phone.
    await page.reload();
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
  });

  test("big photos go in batches, one tap each", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 100 * MB); // 100 MB each: one per 150 MB batch
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 3 photos to your phone" }).click();
    for (const k of [1, 2, 3]) {
      const b = bar.getByRole("button", { name: `Tap to save photo ${k}` });
      await expect(b).toBeVisible();
      if (k > 1) await expect(bar.getByRole("status")).toHaveText(`${k - 1} of 3 saved. Next: ${k}.`);
      await b.click();
    }
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
    expect((await shares(page)).map((s) => s.n)).toEqual([1, 1, 1]);
  });

  test("a cancelled share sheet saves nothing and can be opened again", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "abort"; });
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await bar.getByRole("button", { name: "Tap to save 2 photos" }).click();
    await expect(bar.getByRole("status")).toHaveText("Not saved. Tap to open the share sheet again.");
    await expect(bar.getByRole("button", { name: "Tap to save 2 photos" })).toBeVisible();
    await page.reload();
    await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toBeVisible();
  });

  test("without a share sheet for files the photos download instead", async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const got: string[] = [];
    page.on("download", (d) => got.push(d.suggestedFilename()));
    await page.getByTestId("event-actions").getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(page.getByTestId("event-actions").getByRole("button", { name: "Saved all 2 · save again" })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => got.length).toBe(2);
  });

  test("a missing original stops with a clear message and a retry", async ({ page }) => {
    await stubShare(page);
    const { eventId, keys } = await setup(page, 2);
    await s3().send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: keys[0] }));
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(bar.getByRole("status")).toHaveText("Couldn’t get all the photos. Check the connection and try again.");
    await expect(bar.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(await shares(page)).toEqual([]);
  });

  test("Select mode saves the ticked photos to the phone", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    for (const n of ["night-3.jpg", "night-1.jpg"]) await page.getByRole("img", { name: new RegExp(`^${n}`) }).click();
    const sel = page.getByTestId("selection-bar");
    // The ticked photos are fetched while ticking (owner, 27 Dec): one tap opens the share sheet.
    const one = sel.getByRole("button", { name: "Tap to save 2 photos" });
    await expect(one).toBeVisible();
    await one.click();
    await expect(sel.getByRole("button", { name: "Saved all 2 · save again" })).toBeVisible();
    expect((await shares(page))[0].names.sort()).toEqual(["night-1.jpg", "night-3.jpg"]);
  });
});

test("a computer keeps the zip", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { eventId } = await setup(page, 2);
  await page.goto(`/events/${eventId}`);
  const bar = page.getByTestId("event-actions");
  await expect(bar.getByRole("button", { name: "Download all 2 photos" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /to your phone/ })).toBeHidden();
  await expect(bar.getByRole("button", { name: "Upload photos" })).toContainText("Upload photos");
});

test.describe("phone, more", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a browser that refuses the real files downloads them instead (e.g. HEIC on Android)", async ({ page }) => {
    // canShare accepts the tiny test JPEG but refuses the real photos.
    await page.addInitScript(() => {
      navigator.canShare = (d?: ShareData) => (d?.files ?? []).every((f) => f.name === "test.jpg");
      navigator.share = async () => { throw new Error("should not be called"); };
    });
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const got: string[] = [];
    page.on("download", (d) => got.push(d.suggestedFilename()));
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await bar.getByRole("button", { name: "Tap to save 2 photos" }).click();
    await expect(bar.getByRole("button", { name: "Saved all 2 · save again" })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => got.length).toBe(2);
  });

  test("halfway through, a reload offers only the photos not saved yet", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 100 * MB); // one photo per batch
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 3 photos to your phone" }).click();
    await bar.getByRole("button", { name: "Tap to save photo 1" }).click();
    await expect(bar.getByRole("button", { name: "Tap to save photo 2" })).toBeVisible();
    await page.reload();
    await bar.getByRole("button", { name: "Save the other 2 photos" }).click();
    await bar.getByRole("button", { name: "Tap to save photo 1" }).click();
    await bar.getByRole("button", { name: "Tap to save photo 2" }).click();
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
    // The page's share stub is fresh after the reload: two more shares, of the two photos not saved before.
    expect((await shares(page)).flatMap((s) => s.names).sort()).toEqual(["night-1.jpg", "night-2.jpg"]);
  });
});

// Owner, 27 Dec: a line appeared above the button while it worked and pushed it down; the Select bar's Save and Cancel
// ended up out of line. The bars now keep their height and the buttons stay in one row in every state.
test.describe("phone, nothing moves", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the bottom bar keeps its height from idle to saved", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.route(/\/api\/photos\/.*\/download/, async (r) => { await new Promise((x) => setTimeout(x, 400)); await r.continue(); });
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    const start = bar.getByRole("button", { name: "Save 2 photos to your phone" });
    await expect(start).toBeVisible();
    const h0 = (await bar.boundingBox())!.height;
    await start.click();
    await expect(bar.getByRole("button", { name: /^Getting photos… \d of 2$/ })).toBeVisible();
    expect((await bar.boundingBox())!.height).toBe(h0);
    await bar.getByRole("button", { name: "Tap to save 2 photos" }).click();
    await expect(bar.getByRole("button", { name: "Saved all 2 · save again" })).toBeVisible();
    expect((await bar.boundingBox())!.height).toBe(h0);
  });

  test("in Select mode a change of selection never shares the photos fetched for the earlier one", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    await page.getByRole("img", { name: /^night-3\.jpg/ }).click();
    await expect(sel.getByRole("button", { name: "Tap to save 1 photo" })).toBeVisible();
    // Tick another and tap at once, before the new selection is fetched (downloads stalled): nothing is shared yet.
    await page.route(/\/api\/photos\/.*\/download/, async (r) => { await new Promise((x) => setTimeout(x, 700)); await r.continue(); });
    await page.getByRole("img", { name: /^night-2\.jpg/ }).click();
    await sel.getByRole("button", { name: /to your phone|Getting/ }).click();
    expect(await shares(page)).toEqual([]);
    await sel.getByRole("button", { name: "Tap to save 2 photos" }).click();
    expect((await shares(page)).map((x) => x.names.sort())).toEqual([["night-2.jpg", "night-3.jpg"]]);
  });

  test("in Select mode photos already saved aren't shared again", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    await page.getByRole("img", { name: /^night-3\.jpg/ }).click();
    await sel.getByRole("button", { name: "Tap to save 1 photo" }).click();
    await expect(sel.getByRole("button", { name: "Saved all 1 · save again" })).toBeVisible();
    await page.getByRole("img", { name: /^night-2\.jpg/ }).click();
    await sel.getByRole("button", { name: "Tap to save 1 photo" }).click();
    expect((await shares(page)).map((x) => x.names)).toEqual([["night-3.jpg"], ["night-2.jpg"]]);
  });

  test("in Select mode Save and Cancel stay in one row, also after a cancelled sheet", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    for (const n of ["night-3.jpg", "night-2.jpg"]) await page.getByRole("img", { name: new RegExp(`^${n}`) }).click();
    const sel = page.getByTestId("selection-bar");
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "abort"; });
    const save = sel.getByRole("button", { name: "Tap to save 2 photos" });
    await save.click();
    await expect(sel.getByRole("status").filter({ hasText: "Not saved" })).toBeAttached();
    const cancel = sel.getByRole("button", { name: "Cancel" });
    const [s1, c1] = [(await save.boundingBox())!, (await cancel.boundingBox())!];
    expect(Math.abs(s1.y - c1.y)).toBeLessThan(2);
    expect(Math.abs(s1.height - c1.height)).toBeLessThan(2);
  });
});
