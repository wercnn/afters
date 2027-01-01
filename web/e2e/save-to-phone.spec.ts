// 1.6lb Save to phone (owner picks 27 Dec): on a phone the one-row bar has "+" and "Save N photos to your phone"; the
// originals go to the share sheet in batches of about 150 MB, one tap per batch; where the share sheet can't take files
// they download instead; when done the button says "Saved all N · save again" (remembered on this phone). Computers
// keep the zip.
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ANDROID, IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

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
// A share sheet that records what it was given. Like Safari it refuses without a recent tap (NotAllowedError);
// `__shareMode` "abort" makes it act like a cancelled sheet.
const stubShare = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as { __shares: { n: number; names: string[]; types: string[] }[]; __shareMode: string; __tapMs: number };
  w.__shares = []; w.__shareMode = "ok"; w.__tapMs = 5000;
  let lastTap = 0;
  addEventListener("pointerdown", () => { lastTap = Date.now(); }, true);
  navigator.canShare = () => true;
  navigator.share = async (d?: ShareData) => {
    if (Date.now() - lastTap > w.__tapMs) throw new DOMException("no recent tap", "NotAllowedError");
    if (w.__shareMode === "abort") throw new DOMException("cancelled", "AbortError");
    const files = d?.files ?? [];
    w.__shares.push({ n: files.length, names: files.map((f) => f.name), types: files.map((f) => f.type) });
  };
});
const shares = (page: Page) => page.evaluate(() => (window as unknown as { __shares: { n: number; names: string[]; types: string[] }[] }).__shares);

// A fallback download is never called "Saved" (1.8w, owner 27 Dec): it says the download started and where it went.
async function expectDownloadNotSaved(bar: Locator) {
  await expect(bar.getByRole("button", { name: "Download started (in Files)" })).toBeVisible({ timeout: 10_000 });
  await expect(bar.getByRole("status")).toHaveText("Download started: 2 photos. This browser couldn’t save to Photos, so they went to Files instead.");
  await expect(bar.getByText(/Saved/)).toHaveCount(0);
  // Not remembered as saved: after a reload the button offers all of them again.
  await bar.page().reload();
  await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toBeVisible();
}

test.describe("phone", () => {
  test.use(IPHONE);

  test("one row: + and Save; one tap fetches the photos and opens the share sheet", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    const up = bar.getByRole("button", { name: "Upload photos" });
    const save = bar.getByRole("button", { name: "Save 3 photos to your phone" });
    await expect(save).toBeVisible();
    const [u, s] = [(await up.boundingBox())!, (await save.boundingBox())!];
    expect(Math.abs(u.y - s.y)).toBeLessThan(2);
    await expect(bar.getByRole("button", { name: /zip|Preparing/ })).toHaveCount(0);

    await save.click();
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
    expect(await shares(page)).toEqual([{ n: 3, names: ["night-3.jpg", "night-2.jpg", "night-1.jpg"], types: ["image/jpeg", "image/jpeg", "image/jpeg"] }]);
    await page.reload();
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
  });

  test("big photos go in batches: the first in the same tap, then one tap each", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 100 * MB); // 100 MB each: one per 150 MB batch
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 3 photos to your phone" }).click();
    for (const k of [2, 3]) {
      const b = bar.getByRole("button", { name: `Tap to save photo ${k}` });
      await expect(b).toBeVisible();
      await expect(bar.getByRole("status")).toHaveText(`${k - 1} saved. Next: ${k}.`);
      await b.click();
    }
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
    expect((await shares(page)).map((s) => s.n)).toEqual([1, 1, 1]);
  });

  test("a slow fetch: the share sheet needs one more tap", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 1);
    // The fetch takes longer than the browser counts a tap for (here 300 ms).
    await page.route(/\/api\/photos\/.*\/download/, async (r) => { await new Promise((x) => setTimeout(x, 900)); await r.continue(); });
    await page.goto(`/events/${eventId}`);
    await page.evaluate(() => { (window as unknown as { __tapMs: number }).__tapMs = 300; });
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 1 photo to your phone" }).click();
    const again = bar.getByRole("button", { name: "Tap to save 1 photo" });
    await expect(again).toBeVisible({ timeout: 15_000 });
    expect(await shares(page)).toEqual([]);
    await again.click();
    await expect(bar.getByRole("button", { name: "Saved all 1 · save again" })).toBeVisible();
    expect((await shares(page)).map((s) => s.n)).toEqual([1]);
  });

  test("a cancelled share sheet saves nothing and can be opened again", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "abort"; });
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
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
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expectDownloadNotSaved(bar);
    await expect.poll(() => got.length).toBe(2);
  });

  test("a browser that refuses the real files downloads them instead (a file type it can't take)", async ({ page }) => {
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
    await expectDownloadNotSaved(bar);
    await expect.poll(() => got.length).toBe(2);
  });

  test("a share that fails for another reason downloads the photos instead", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.canShare = () => true;
      navigator.share = async () => { throw new TypeError("share failed"); };
    });
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const got: string[] = [];
    page.on("download", (d) => got.push(d.suggestedFilename()));
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expectDownloadNotSaved(bar);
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
    await expect(bar.getByRole("button", { name: "Couldn’t get them · try again" })).toBeVisible();
    expect(await shares(page)).toEqual([]);
  });

  test("halfway through, a reload offers only the photos not saved yet", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 100 * MB); // one photo per batch
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 3 photos to your phone" }).click();
    await expect(bar.getByRole("button", { name: "Tap to save photo 2" })).toBeVisible();
    await page.reload();
    await bar.getByRole("button", { name: "Save the other 2 photos" }).click();
    await bar.getByRole("button", { name: "Tap to save photo 2" }).click();
    await expect(bar.getByRole("button", { name: "Saved all 3 · save again" })).toBeVisible();
    expect((await shares(page)).flatMap((s) => s.names).sort()).toEqual(["night-1.jpg", "night-2.jpg"]);
  });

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
    await expect(bar.getByRole("button", { name: "Saved all 2 · save again" })).toBeVisible();
    expect((await bar.boundingBox())!.height).toBe(h0);
  });
});

// Select mode on a phone (owner, 27 Dec): nothing is fetched while ticking; one tap fetches the ticked photos and opens
// the share sheet; then Select mode ends. No "N selected" line: the button carries the count.
test.describe("phone, Select mode", () => {
  test.use(IPHONE);

  test("tick, untick, tick: nothing is fetched; one tap saves the ticked photos and leaves Select mode", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    const fetched: string[] = [];
    page.on("request", (r) => { if (/\/api\/photos\/.*\/download/.test(r.url())) fetched.push(r.url()); });
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    await expect(sel.getByRole("button", { name: "Tick photos to save them" })).toBeDisabled();
    const tick = (n: string) => page.getByRole("img", { name: new RegExp(`^${n}`) }).click();
    await tick("night-3.jpg"); await tick("night-1.jpg"); await tick("night-1.jpg"); await tick("night-2.jpg"); // one by accident, unticked
    // No visible "N selected" line: it is read out only (a 1 px sr-only box), the button carries the count.
    const status = sel.getByRole("status").filter({ hasText: /selected/ });
    await expect(status).toHaveText("2 selected");
    expect((await status.boundingBox())!.height).toBeLessThanOrEqual(1);
    await page.waitForTimeout(800);
    expect(fetched).toEqual([]);
    const save = sel.getByRole("button", { name: "Save 2 photos to your phone" });
    const cancel = sel.getByRole("button", { name: "Cancel" });
    const [s1, c1] = [(await save.boundingBox())!, (await cancel.boundingBox())!];
    expect(Math.abs(s1.y - c1.y)).toBeLessThan(2); // one row
    await save.click();
    await expect(sel).toBeHidden(); // Select mode ends
    expect((await shares(page)).map((x) => x.names.sort())).toEqual([["night-2.jpg", "night-3.jpg"]]);
    expect(fetched).toHaveLength(2);
    await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
  });

  test("a cancelled sheet keeps Select mode, the ticks, and Save and Cancel in one row", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("img", { name: /^night-2\.jpg/ }).click();
    const sel = page.getByTestId("selection-bar");
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "abort"; });
    await sel.getByRole("button", { name: "Save 1 photo to your phone" }).click();
    const again = sel.getByRole("button", { name: "Tap to save 1 photo" });
    await expect(again).toBeVisible();
    await expect(page.getByRole("button", { name: /^night-2\.jpg/ })).toHaveAttribute("aria-pressed", "true");
    const [s1, c1] = [(await again.boundingBox())!, (await sel.getByRole("button", { name: "Cancel" }).boundingBox())!];
    expect(Math.abs(s1.y - c1.y)).toBeLessThan(2);
    expect(Math.abs(s1.height - c1.height)).toBeLessThan(2);
  });

  test("after a cancelled sheet, a changed selection saves exactly what is ticked now", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    await page.getByRole("img", { name: /^night-3\.jpg/ }).click();
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "abort"; });
    await sel.getByRole("button", { name: "Save 1 photo to your phone" }).click();
    await expect(sel.getByRole("button", { name: "Tap to save 1 photo" })).toBeVisible();
    // Tick one more, keeping night-3 ticked: the bar must offer the new selection, not share the earlier file alone.
    await page.getByRole("img", { name: /^night-2\.jpg/ }).click();
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "ok"; });
    await sel.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(sel).toBeHidden();
    expect((await shares(page)).map((x) => x.names.sort())).toEqual([["night-2.jpg", "night-3.jpg"]]);
  });
});

// Owner, 27 Dec: on an iPhone the viewer's "Download photo" landed in Files as a file. A phone now saves the open
// photo into Photos through the share sheet; a computer keeps the download.
test.describe("phone, photo viewer", () => {
  test.use(IPHONE);

  test("Save to phone in the viewer shares that one photo", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("img", { name: /^night-1\.jpg/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("link", { name: "Download photo" })).toBeHidden();
    await dialog.getByRole("button", { name: "Save to phone" }).click();
    await expect(dialog.getByRole("button", { name: "Saved" })).toBeVisible();
    expect(await shares(page)).toEqual([{ n: 1, names: ["night-1.jpg"], types: ["image/jpeg"] }]);
  });
});

test("a computer's viewer keeps Download photo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { eventId } = await setup(page, 1);
  await page.goto(`/events/${eventId}`);
  await page.getByRole("img", { name: /^night-1\.jpg/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("link", { name: "Download photo" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save to phone" })).toBeHidden();
});

test("a computer keeps the zip", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { eventId } = await setup(page, 2);
  await page.goto(`/events/${eventId}`);
  const bar = page.getByTestId("event-actions");
  await expect(bar.getByRole("button", { name: "Download 2 photos" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /to your phone/ })).toBeHidden();
  await expect(bar.getByRole("button", { name: "Upload photos" })).toContainText("Upload photos");
});

// 1.8w (owner decision A, 27 Dec): the device decides, not the window width.
test.describe("Android", () => {
  test.use(ANDROID);

  test("plain downloads, never the share sheet, and never \"Saved\"", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.canShare = () => true;
      navigator.share = async () => { throw new Error("should not be called"); };
    });
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const got: string[] = [];
    page.on("download", (d) => got.push(d.suggestedFilename()));
    const bar = page.getByTestId("event-actions");
    await expect(bar.getByRole("button", { name: /zip|Preparing/ })).toBeHidden();
    await bar.getByRole("button", { name: "Download 2 photos" }).click();
    await expect(bar.getByRole("button", { name: "Download started" })).toBeVisible({ timeout: 10_000 });
    await expect(bar.getByRole("status")).toHaveText("Download started: 2 photos.");
    await expect(bar.getByText(/Saved/)).toHaveCount(0);
    await expect.poll(() => got.length).toBe(2);
    // Select mode and the viewer download too.
    await page.reload();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    await expect(sel.getByRole("button", { name: "Tick photos to download them" })).toBeDisabled();
    await page.getByRole("img", { name: /^night-1\.jpg/ }).click();
    await expect(sel.getByRole("button", { name: "Download 1 photo" })).toBeVisible();
    await sel.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("img", { name: /^night-2\.jpg/ }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Download photo" })).toBeVisible();
  });
});

test("a narrow laptop window still gets the computer download, not Save to phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { eventId } = await setup(page, 2);
  await page.goto(`/events/${eventId}`);
  const bar = page.getByTestId("event-actions");
  await expect(bar.getByRole("button", { name: "Download 2 photos" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /to your phone/ })).toBeHidden();
  // The computer bar's text fits at 390 px: every visible control is on one line, nothing runs off its box or the screen.
  const boxes = await bar.locator("button, a, p").evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && !el.classList.contains("sr-only")).map((el) => {
    const r = el.getBoundingClientRect();
    return { text: el.textContent, wraps: el.scrollHeight > el.clientHeight + 1, overflows: el.scrollWidth > el.clientWidth + 1, left: r.left, right: r.right };
  }));
  expect(boxes.length).toBeGreaterThan(1);
  for (const b of boxes) {
    expect(b.wraps, `${b.text} wraps`).toBe(false);
    expect(b.overflows, `${b.text} runs off its box`).toBe(false);
    expect(b.left, `${b.text} inside the screen (left)`).toBeGreaterThanOrEqual(0);
    expect(b.right, `${b.text} inside the screen (right)`).toBeLessThanOrEqual(390);
  }
  await page.getByRole("img", { name: /^night-1\.jpg/ }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Download photo" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Save to phone" })).toBeHidden();
});

test.describe("an iPad held sideways (its Safari reports a Mac)", () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true,
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15" });

  test("gets Save to phone, not the zip", async ({ page }) => {
    // A real iPad reports 5 touch points; Chromium's touch emulation leaves it at 0.
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await expect(bar.getByRole("button", { name: /zip|Preparing/ })).toBeHidden();
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(bar.getByRole("button", { name: "Saved all 2 · save again" })).toBeVisible({ timeout: 10_000 });
    expect((await shares(page)).map((x) => x.n)).toEqual([2]);
  });
});
