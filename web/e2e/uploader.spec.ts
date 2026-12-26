// Uploader robustness (fix PR 3): timeouts and failures show Retry, expired sessions say "sign in again",
// leaving mid-upload warns, the panel is a dialog on phone, and server errors are readable 503s.
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { finishProfile, signIn, waitForCodeTemplate } from "./helpers";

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
  await page.getByRole("button", { name: "Join The Regulars" }).click();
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
function withEvent(body: (page: Page, eventId: string) => Promise<void>) {
  return async ({ page }: { page: Page }) => {
    const eventId = await newEvent(page);
    try { await body(page, eventId); } finally { await cleanup(eventId); }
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
  await page.setViewportSize({ width: 390, height: 844 });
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
}));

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
