// Uploader robustness (fix PR 3): timeouts and failures show Retry, expired sessions say "sign in again",
// leaving mid-upload warns, the panel is a dialog on phone, and server errors are readable 503s.
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { IPHONE, expectVisible, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
test.beforeAll(async () => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
});

// Tiny solid-colour PNG, so tests need no image files.
function png(seed: number) {
  const crc32 = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([seed, 50, 90]).flat())]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array(8).fill(row)))), chunk("IEND", Buffer.alloc(0)),
  ]);
}
const pic = (name: string, seed: number) => ({ name, mimeType: "image/png", buffer: png(seed) });
const PUTS = "**/originals/**"; // the presigned PUT to storage

async function newEvent(page: Page) {
  await signIn(page, `e2e-uploader-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Una");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Uploader night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

async function cleanup(eventId: string) {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
  const ids = (left ?? []).map((p) => p.id);
  if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
  await admin.from("events").delete().eq("id", eventId);
  const s3c = new S3Client({
    endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  });
  const Bucket = process.env.S3_BUCKET!;
  const listed = await s3c.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
  const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
  if (Objects.length) await s3c.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
}

// Runs a test body inside a fresh event and always cleans it up.
// With a device (IPHONE), the test runs in a new context with that identity, not a desktop Chrome at phone width.
function withEvent(body: (page: Page, eventId: string) => Promise<void>, device?: typeof IPHONE) {
  return async ({ page: desktop, browser }: { page: Page; browser: Browser }) => {
    const ctx = device ? await browser.newContext(device) : undefined;
    const page = ctx ? await ctx.newPage() : desktop;
    const eventId = await newEvent(page);
    try { await body(page, eventId); } finally { await cleanup(eventId); await ctx?.close(); }
  };
}

test("a failed PUT shows Failed with Retry, and Retry finishes", withEvent(async (page) => {
  await page.route(PUTS, (route) => route.request().method() === "PUT" ? route.abort("timedout") : route.continue());
  await page.getByLabel("Choose photos").setInputFiles(pic("t.png", 11));
  const row = page.locator("li").filter({ hasText: "t.png" });
  await expect(row.getByText(/^Failed, /)).toBeVisible();
  await page.unroute(PUTS);
  await row.getByRole("button", { name: "Retry" }).click();
  await expect(row).toHaveAttribute("data-status", "done");
}));

test("an expired session says signed out with a Sign in again link, not Retry", withEvent(async (page, eventId) => {
  await page.route("**/api/uploads/prepare", (route) => route.fulfill({ status: 401, json: { error: "Sign in first" } }));
  await page.getByLabel("Choose photos").setInputFiles(pic("s.png", 21));
  const row = page.locator("li").filter({ hasText: "s.png" });
  await expect(row.getByText("Failed, signed out")).toBeVisible();
  await expect(row.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", `/signin?next=/events/${eventId}`);
  await expect(row.getByRole("button", { name: "Retry" })).toHaveCount(0);
}));

test("leaving is warned about only while an upload is in flight", withEvent(async (page) => {
  const warns = () => page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  await page.route(PUTS, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await page.getByLabel("Choose photos").setInputFiles(pic("l.png", 31));
  await expect(page.getByText(/Uploading, \d+%/)).toBeVisible();
  expect(await warns()).toBe(true);
  await expect(page.locator('li[data-status="done"]')).toHaveCount(1, { timeout: 15_000 });
  expect(await warns()).toBe(false);
}));

test("a failure after Close shows a pill that reopens the panel", withEvent(async (page) => {
  await page.route(PUTS, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await new Promise((r) => setTimeout(r, 1500));
    await route.abort("failed");
  });
  await page.getByLabel("Choose photos").setInputFiles(pic("c.png", 41));
  await expect(page.getByText(/Uploading, \d+%/)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("region", { name: "Uploads" })).toHaveCount(0);
  await page.getByRole("button", { name: "1 needs a retry" }).click();
  await expect(page.locator('li[data-status="failed"]')).toHaveCount(1);
}));

test("on a phone the panel is a dialog that holds focus", withEvent(async (page) => {
  await page.getByLabel("Choose photos").setInputFiles(pic("p.png", 51));
  const dialog = page.getByRole("dialog", { name: "Uploads" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  const inside = () => page.evaluate(() => document.querySelector('[role="dialog"]')!.contains(document.activeElement));
  expect(await inside()).toBe(true);
  for (let i = 0; i < 5; i++) { await page.keyboard.press("Tab"); expect(await inside()).toBe(true); }
  await page.keyboard.press("Shift+Tab");
  expect(await inside()).toBe(true);
  await expect(dialog.locator('p[aria-live="polite"]')).toHaveCount(1);
}, IPHONE));

test("a 503 from the server shows its message, and Retry works", withEvent(async (page) => {
  await page.route("**/api/uploads/complete", (route) =>
    route.fulfill({ status: 503, json: { error: "Storage is busy. Please retry." } }));
  await page.getByLabel("Choose photos").setInputFiles(pic("b.png", 61));
  const row = page.locator("li").filter({ hasText: "b.png" });
  await expect(row.getByText("Failed, storage is busy. Please retry")).toBeVisible();
  await page.unroute("**/api/uploads/complete");
  await row.getByRole("button", { name: "Retry" }).click();
  await expect(row).toHaveAttribute("data-status", "done");
}));

test("after Close, an in-flight upload keeps a pill that reopens the panel", withEvent(async (page) => {
  await page.route(PUTS, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue();
  });
  await page.getByLabel("Choose photos").setInputFiles([pic("i1.png", 71), pic("i2.png", 72)]);
  await expect(page.getByText(/Uploading, \d+%/).first()).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("region", { name: "Uploads" })).toHaveCount(0);
  const pill = page.getByRole("button", { name: "Uploading 2…" });
  await expect(pill).toBeVisible();
  await pill.click();
  await expect(page.getByRole("region", { name: "Uploads" })).toBeVisible();
  await expect(page.locator('li[data-status="done"]')).toHaveCount(2, { timeout: 30_000 });
}));

test("rows that failed while offline retry by themselves when the connection returns", withEvent(async (page) => {
  // Offline fails fast here; the route makes it deterministic (a pooled keep-alive request can otherwise hang).
  const API = "**/api/uploads/**";
  await expect(page.getByLabel("Choose photos")).toBeAttached(); // the page must be fully loaded before the network goes
  await page.route(API, (route) => route.abort("internetdisconnected"));
  await page.context().setOffline(true);
  await page.getByLabel("Choose photos").setInputFiles([pic("o1.png", 81), pic("o2.png", 82)]);
  await expect(page.locator('li[data-status="failed"]')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "2 didn’t upload" })).toBeVisible();
  await page.unroute(API);
  await page.context().setOffline(false);
  await expect(page.locator('li[data-status="done"]')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Upload finished" })).toBeVisible();
}));

test("a signed-out row is not retried when the connection returns", withEvent(async (page) => {
  await page.route("**/api/uploads/prepare", (route) => route.fulfill({ status: 401, json: { error: "Sign in first" } }));
  await page.getByLabel("Choose photos").setInputFiles(pic("so.png", 83));
  await expect(page.locator('li[data-status="failed"]')).toHaveCount(1);
  await page.unroute("**/api/uploads/prepare");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(1500);
  await expect(page.locator('li[data-status="failed"]')).toHaveCount(1);
  await expect(page.getByText("Failed, signed out")).toBeVisible();
}));

test("Retry all retries every failed row, and the heading and bar don't claim success", withEvent(async (page) => {
  await page.route(PUTS, (route) => route.request().method() === "PUT" ? route.abort("failed") : route.continue());
  await page.getByLabel("Choose photos").setInputFiles([pic("r1.png", 91), pic("r2.png", 92), pic("r3.png", 93)]);
  await expect(page.locator('li[data-status="failed"]')).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "3 didn’t upload" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Overall upload progress" })).toHaveAttribute("aria-valuenow", "0");
  await page.unroute(PUTS);
  await page.getByRole("button", { name: "Retry all" }).click();
  await expect(page.locator('li[data-status="done"]')).toHaveCount(3, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Retry all" })).toHaveCount(0);
}));

test("one failed row has Retry but no Retry all", withEvent(async (page) => {
  await page.route(PUTS, (route) => route.request().method() === "PUT" ? route.abort("failed") : route.continue());
  await page.getByLabel("Choose photos").setInputFiles(pic("one.png", 94));
  await expect(page.getByRole("heading", { name: "1 didn’t upload" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry all" })).toHaveCount(0);
}));

// 1.8i shared full-screen helper: Back closes the phone panel, and the uploads keep running.
test("on a phone, Back closes the upload panel and the uploads keep running", withEvent(async (page, eventId) => {
  await page.route(PUTS, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await page.getByLabel("Choose photos").setInputFiles(pic("k.png", 81));
  await expect(page.getByRole("dialog", { name: "Uploads" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("region", { name: "Uploads" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/events/${eventId}$`));
  await expectVisible(page.getByRole("button", { name: "Uploading 1…" }));
  await page.getByRole("button", { name: "Uploading 1…" }).click();
  await expect(page.locator('li[data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
}, IPHONE));

// 1.8o: on a phone the reopen pill sits above the fixed Upload photos bar, not on top of it.
test.describe("on a phone (by device: a computer's bar is at the top, ADR-0024)", () => {
  test.use(IPHONE);
  test("on a phone, the upload pill sits above the bottom bar", withEvent(async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(PUTS, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await new Promise((r) => setTimeout(r, 4000));
      await route.continue();
    });
    await page.getByLabel("Choose photos").setInputFiles(pic("pill.png", 91));
    await expect(page.getByRole("dialog", { name: "Uploads" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    const pill = page.getByRole("button", { name: "Uploading 1…" });
    await expect(pill).toBeVisible();
    const p = (await pill.boundingBox())!, bar = (await page.getByTestId("event-actions").boundingBox())!;
    expect(p.y + p.height).toBeLessThanOrEqual(bar.y);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(0); // still going when measured
    await pill.click();
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1, { timeout: 30_000 });
  }));
});

// 1.8u: the phone top bar is pinned (its own stacking context); the open menu must still cover the upload pill.
test("on a phone the open menu covers the upload pill", withEvent(async (page) => {
  await page.route(PUTS, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await new Promise((r) => setTimeout(r, 6000));
    await route.continue();
  });
  await page.getByLabel("Choose photos").setInputFiles([pic("m1.png", 81)]);
  await page.getByRole("button", { name: "Close" }).click();
  const pill = page.getByRole("button", { name: "Uploading 1…" });
  await expect(pill).toBeVisible();
  await page.getByRole("button", { name: "All events" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const onTop = await pill.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return !!hit && !!hit.closest(".fixed.inset-0.z-50") && !el.contains(hit);
  });
  expect(onTop).toBe(true);
}, IPHONE));
