// 1.6lb Save to phone (owner picks 27 Dec) on the 1.8yc button standard (ADR-0024 amendment): on a phone the one-row bar
// has "+" and `Save (N)` (`Download (N)` on Android); the originals go to the share sheet in batches of about 150 MB,
// one tap per batch (`Save (31–60)`); where the share sheet can't take files they download instead. The words never
// change while it works: a fill grows behind them, then a tick for 3 s. Problems are a line on the Select row. What is
// saved is remembered on this phone. Computers keep the zip.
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
async function setup(page: Page, n: number, bytes = 2 * MB, sam = 0) {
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
  // Sam's photos (for the person filter); only their rows matter, so no originals in storage.
  if (sam > 0) {
    await db.from("group_members").upsert([{ group_id: g.id, user_id: SAM, role: "member" }], { onConflict: "group_id,user_id", ignoreDuplicates: true });
    await db.from("photos").insert(Array.from({ length: sam }, (_, i) => ({ event_id: eventId, uploader_id: SAM, storage_key: `x/${eventId}/s${i}`, sha256: `${eventId}-s${i}`,
      status: "ready", thumb_key: `x/${eventId}/s${i}-thumb`, original_filename: `sam-${i + 1}.jpg`, mime_type: "image/jpeg", bytes })));
  }
  return { eventId, keys };
}
const SAM = "22222222-2222-2222-2222-222222222222";
// The bar's button: its visible words are "Save (N)" / "Download (N)". The fill and the tick are read from it.
const fillWidth = (bar: Locator) => bar.getByTestId("save-fill").evaluate((el) => el.getBoundingClientRect().width);
const selectRowNote = (page: Page, text: string | RegExp) => page.getByRole("region", { name: "Photos" }).getByText(text);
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
  await expect(bar.getByRole("status").first()).toHaveText("Download started: 2 photos.", { timeout: 10_000 });
  // The line is on the Select row, not in the button, and never says "Saved".
  await expect(selectRowNote(bar.page(), "They went to Files, not Photos. This browser can’t save to Photos.")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toHaveText("Save (2)");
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

    await expect(save).toHaveText("Save (3)");
    await save.click();
    await expect(bar.getByRole("button", { name: "Save all 3 photos to your phone again" })).toHaveText("Save (3)");
    expect(await shares(page)).toEqual([{ n: 3, names: ["night-3.jpg", "night-2.jpg", "night-1.jpg"], types: ["image/jpeg", "image/jpeg", "image/jpeg"] }]);
    await page.reload();
    await expect(bar.getByRole("button", { name: "Save all 3 photos to your phone again" })).toHaveText("Save (3)");
  });

  test("big photos go in batches: the first in the same tap, then one tap each", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 100 * MB); // 100 MB each: one per 150 MB batch
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 3 photos to your phone" }).click();
    for (const k of [2, 3]) {
      const b = bar.getByRole("button", { name: `Save photo ${k} to your phone` });
      await expect(b).toHaveText(`Save (${k})`); // a range of one: the number itself
      await expect(bar.getByRole("status")).toHaveText(`${k - 1} saved. Next: ${k}.`);
      await b.click();
    }
    await expect(bar.getByRole("button", { name: "Save all 3 photos to your phone again" })).toBeVisible();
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
    await expect(selectRowNote(page, "Tap Save to open the share sheet.")).toBeVisible({ timeout: 15_000 });
    const again = bar.getByRole("button", { name: "Save 1 photo to your phone" });
    await expect(again).toHaveText("Save (1)"); // the button is back to normal
    expect(await shares(page)).toEqual([]);
    await again.click();
    await expect(bar.getByRole("button", { name: "Save all 1 photo to your phone again" })).toBeVisible();
    expect((await shares(page)).map((s) => s.n)).toEqual([1]);
  });

  test("a cancelled share sheet saves nothing and can be opened again", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "abort"; });
    await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toBeVisible();
    const h0 = (await bar.boundingBox())!.height;
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(selectRowNote(page, "Not saved. Tap Save to open the share sheet again.")).toBeVisible();
    await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toHaveText("Save (2)");
    expect((await bar.boundingBox())!.height).toBe(h0); // the line is on the Select row, the bar did not move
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
    await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toBeVisible();
    const h0 = (await bar.boundingBox())!.height;
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t get them. Check the connection and try again." })).toBeVisible();
    await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toHaveText("Save (2)"); // back to normal
    expect((await bar.boundingBox())!.height).toBe(h0);
    expect(await shares(page)).toEqual([]);
  });

  test("halfway through, a reload offers only the photos not saved yet", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 100 * MB); // one photo per batch
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 3 photos to your phone" }).click();
    await expect(bar.getByRole("button", { name: "Save photo 2 to your phone" })).toBeVisible();
    await page.reload();
    const rest = bar.getByRole("button", { name: "Save the 2 photos not yet saved to your phone" });
    await expect(rest).toHaveText("Save (2)");
    await rest.click();
    await bar.getByRole("button", { name: "Save photo 2 to your phone" }).click();
    await expect(bar.getByRole("button", { name: "Save all 3 photos to your phone again" })).toBeVisible();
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
    const btn = bar.locator("button:has([data-testid=save-fill])");
    const w0 = (await btn.boundingBox())!.width;
    await start.click();
    await expect(start).toHaveAttribute("aria-busy", "true");
    await expect(start).toHaveText("Save (2)"); // the words never change while it works
    expect((await bar.boundingBox())!.height).toBe(h0);
    expect((await btn.boundingBox())!.width).toBe(w0);
    await expect(bar.getByRole("button", { name: "Save all 2 photos to your phone again" })).toBeVisible();
    expect((await bar.boundingBox())!.height).toBe(h0);
    expect((await btn.boundingBox())!.width).toBe(w0); // idle, working, done: the same size
  });
});

// 1.8yc (owner, 1 Jan): the phone's button follows the computer's standard.
test.describe("phone, the button standard (1.8yc)", () => {
  test.use(IPHONE);
  const button = (bar: Locator) => bar.locator("button:has([data-testid=save-fill])");

  test("labels: everyone, one person, Select with 0 and with 3 ticked", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 3, 2 * MB, 2);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    const all = bar.getByRole("button", { name: "Save 5 photos to your phone" });
    await expect(all).toHaveText("Save (5)"); // no names, no "photos"
    const w = (await all.boundingBox())!.width;
    await page.goto(`/events/${eventId}?by=${SAM}`);
    const sam = bar.getByRole("button", { name: "Save Sam’s 2 photos" });
    await expect(sam).toHaveText("Save (2)");
    expect((await sam.boundingBox())!.width).toBe(w); // the same size for any count
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    const zero = sel.getByRole("button", { name: "Save 0 ticked photos" });
    await expect(zero).toBeDisabled();
    await expect(zero).toHaveText("Save (0)");
    const w0 = (await zero.boundingBox())!.width, h0 = (await sel.boundingBox())!.height;
    for (const n of ["night-1", "night-2", "night-3"]) await page.getByRole("img", { name: new RegExp(`^${n}\\.jpg`) }).click();
    const three = sel.getByRole("button", { name: "Save 3 ticked photos to your phone" });
    await expect(three).toHaveText("Save (3)");
    expect((await three.boundingBox())!.width).toBe(w0);
    expect((await sel.boundingBox())!.height).toBe(h0);
  });

  test("the fill grows with each photo and never shrinks; then a tick for 3 s, then the icon again", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 4);
    await page.route(/\/api\/photos\/.*\/download/, async (r) => { await new Promise((x) => setTimeout(x, 500)); await r.continue(); });
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    const save = button(bar);
    await expect(save).toHaveText("Save (4)");
    await expect(save.locator("svg.dl-pop")).toHaveCount(0);
    await save.click();
    const seen: number[] = [];
    await expect.poll(async () => {
      if ((await save.getAttribute("aria-busy")) === "true") seen.push(await fillWidth(bar));
      return await save.getAttribute("data-state");
    }, { intervals: [40], timeout: 15_000 }).toBe("done");
    const width = (await save.boundingBox())!.width;
    expect(seen.length).toBeGreaterThan(3);
    expect(seen).toEqual([...seen].sort((a, b) => a - b)); // never shrinks
    expect(seen.some((x) => x > 0 && x < width - 2)).toBe(true); // partway at some point
    await expect(save.locator("svg.dl-pop")).toHaveCount(1); // the tick
    await expect.poll(() => save.locator("svg.dl-pop").count(), { timeout: 6000 }).toBe(0); // back to the phone icon after about 3 s
    await expect(save).not.toHaveAttribute("data-state", "done");
  });

  test("after some are saved the button offers only the rest: Save (5)", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 8);
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    for (const n of [1, 2, 3]) await page.getByRole("img", { name: new RegExp(`^night-${n}\\.jpg`) }).click();
    await page.getByTestId("selection-bar").getByRole("button", { name: "Save 3 ticked photos to your phone" }).click();
    const bar = page.getByTestId("event-actions");
    const rest = bar.getByRole("button", { name: "Save the 5 photos not yet saved to your phone" });
    await expect(rest).toHaveText("Save (5)");
    await rest.click();
    await expect(bar.getByRole("button", { name: "Save all 8 photos to your phone again" })).toHaveText("Save (8)");
    expect((await shares(page)).map((x) => x.n)).toEqual([3, 5]);
  });

  test("saving what is saved asks first: Keep it cancels, Save again saves", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    const save = bar.getByRole("button", { name: "Save all 2 photos to your phone again" });
    await expect(save).toHaveText("Save (2)");
    const [box, h0] = [(await save.boundingBox())!, (await bar.boundingBox())!.height];
    await save.click();
    const ask = page.getByRole("group", { name: "Save again?" });
    await expect(ask).toHaveText(/All 2 are already in your Photos\. Save them again\?/);
    expect(await save.boundingBox()).toEqual(box); // nothing in the bar moved
    expect((await bar.boundingBox())!.height).toBe(h0);
    await ask.getByRole("button", { name: "Keep it" }).click();
    await expect(ask).toHaveCount(0);
    await expect(save).toBeFocused();
    expect((await shares(page)).length).toBe(1);
    await save.click();
    await page.keyboard.press("Escape"); // Escape is Keep it too
    await expect(ask).toHaveCount(0);
    await save.click();
    await ask.getByRole("button", { name: "Save again" }).dblclick(); // a double tap is one save
    await expect.poll(async () => (await shares(page)).length).toBe(2);
    await page.waitForTimeout(500);
    expect((await shares(page)).length).toBe(2);
  });

  test("more than 30 photos: the next batch reads Save (31–35)", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 35);
    await page.goto(`/events/${eventId}`);
    const bar = page.getByTestId("event-actions");
    const save = bar.getByRole("button", { name: "Save 35 photos to your phone" });
    await expect(save).toHaveText("Save (35)");
    const w = (await save.boundingBox())!.width;
    await save.click();
    const next = bar.getByRole("button", { name: "Save photos 31–35 to your phone" });
    await expect(next).toHaveText("Save (31–35)");
    expect((await next.boundingBox())!.width).toBe(w);
    await next.click();
    await expect(bar.getByRole("button", { name: "Save all 35 photos to your phone again" })).toBeVisible();
    expect((await shares(page)).map((x) => x.n)).toEqual([30, 5]);
  });

  test("signed out: a line on the Select row, the button back to normal", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.goto(`/events/${eventId}`);
    await page.context().clearCookies();
    const bar = page.getByTestId("event-actions");
    await bar.getByRole("button", { name: "Save 2 photos to your phone" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "You’re signed out. Sign in again, then try again." })).toBeVisible();
    await expect(bar.getByRole("button", { name: "Save 2 photos to your phone" })).toHaveText("Save (2)");
    expect(await shares(page)).toEqual([]);
  });

  test("a double tap on Save fetches and shares once", async ({ page }) => {
    await stubShare(page);
    const { eventId } = await setup(page, 2);
    await page.route(/\/api\/photos\/.*\/download/, async (r) => { await new Promise((x) => setTimeout(x, 300)); await r.continue(); });
    await page.goto(`/events/${eventId}`);
    const fetched: string[] = [];
    page.on("request", (r) => { if (/\/api\/photos\/.*\/download/.test(r.url())) fetched.push(r.url()); });
    await button(page.getByTestId("event-actions")).dblclick();
    await expect.poll(async () => (await shares(page)).length).toBe(1);
    expect(fetched).toHaveLength(2);
  });

  test("Android: Download (20) with the arrow", async ({ browser }) => {
    const ctx = await browser.newContext(ANDROID);
    const page = await ctx.newPage();
    const { eventId } = await setup(page, 20);
    await page.goto(`/events/${eventId}`);
    const dl = page.getByTestId("event-actions").getByRole("button", { name: "Download 20 photos" });
    await expect(dl).toHaveText("Download (20)");
    await ctx.close();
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
    await expect(sel.getByRole("button", { name: "Save 0 ticked photos" })).toBeDisabled();
    await expect(sel.getByRole("button", { name: "Save 0 ticked photos" })).toHaveText("Save (0)");
    const tick = (n: string) => page.getByRole("img", { name: new RegExp(`^${n}`) }).click();
    await tick("night-3.jpg"); await tick("night-1.jpg"); await tick("night-1.jpg"); await tick("night-2.jpg"); // one by accident, unticked
    // No visible "N selected" line: it is read out only (a 1 px sr-only box), the button carries the count.
    const status = sel.getByRole("status").filter({ hasText: /selected/ });
    await expect(status).toHaveText("2 selected");
    expect((await status.boundingBox())!.height).toBeLessThanOrEqual(1);
    await page.waitForTimeout(800);
    expect(fetched).toEqual([]);
    const save = sel.getByRole("button", { name: "Save 2 ticked photos to your phone" });
    await expect(save).toHaveText("Save (2)");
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
    await sel.getByRole("button", { name: "Save 1 ticked photo to your phone" }).click();
    await expect(selectRowNote(page, "Not saved. Tap Save to open the share sheet again.")).toBeVisible();
    const again = sel.getByRole("button", { name: "Save 1 ticked photo to your phone" });
    await expect(again).toHaveText("Save (1)");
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
    await sel.getByRole("button", { name: "Save 1 ticked photo to your phone" }).click();
    await expect(selectRowNote(page, "Not saved. Tap Save to open the share sheet again.")).toBeVisible();
    // Tick one more, keeping night-3 ticked: the bar must offer the new selection, not share the earlier file alone.
    await page.getByRole("img", { name: /^night-2\.jpg/ }).click();
    await page.evaluate(() => { (window as unknown as { __shareMode: string }).__shareMode = "ok"; });
    await sel.getByRole("button", { name: "Save 2 ticked photos to your phone" }).click();
    await expect(sel).toBeHidden();
    await expect(selectRowNote(page, "Not saved.")).toHaveCount(0); // the old line is gone with it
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
    const dl = bar.getByRole("button", { name: "Download 2 photos" });
    await expect(dl).toHaveText("Download (2)");
    await dl.click();
    await expect(bar.getByRole("status").first()).toHaveText("Download started: 2 photos.", { timeout: 10_000 });
    await expect(dl).toHaveText("Download (2)");
    await expect(bar.getByText(/Saved/)).toHaveCount(0);
    await expect.poll(() => got.length).toBe(2);
    // Select mode and the viewer download too.
    await page.reload();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const sel = page.getByTestId("selection-bar");
    await expect(sel.getByRole("button", { name: "Download 0 ticked photos" })).toBeDisabled();
    await expect(sel.getByRole("button", { name: "Download 0 ticked photos" })).toHaveText("Download (0)");
    await page.getByRole("img", { name: /^night-1\.jpg/ }).click();
    await expect(sel.getByRole("button", { name: "Download 1 ticked photo" })).toHaveText("Download (1)");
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
    await expect(bar.getByRole("button", { name: "Save all 2 photos to your phone again" })).toBeVisible({ timeout: 10_000 });
    expect((await shares(page)).map((x) => x.n)).toEqual([2]);
  });
});
