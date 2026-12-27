import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Route } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { IPHONE, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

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
// Removes the event's rows and every storage object under events/<id>/ (originals, thumbs, zips).
async function cleanup(admin: SupabaseClient, eventId: string) {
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
  // Not paginated: fine for tests, which hold a handful of objects.
  const list = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` }));
  const Objects = (list.Contents ?? []).map((o) => ({ Key: o.Key! }));
  if (Objects.length) await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
}
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
// 32x32 greyscale-ish patterns that a perceptual hash tells apart (solid colours all hash alike).
function patternPng(pixel: (x: number, y: number) => number) {
  const n = 32;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Array.from({ length: n }, (_, y) => Buffer.from([0, ...Array.from({ length: n }, (_, x) => { const v = pixel(x, y); return [v, v, v]; }).flat()]));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("Download all builds a zip with exactly the uploaded originals", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-zip-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Zed");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Zip night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;

  try {
    const files = [
      { name: "first.png", mimeType: "image/png", buffer: png(200, 30, 30) },
      { name: "second.png", mimeType: "image/png", buffer: png(30, 30, 200) },
    ];
    await page.getByLabel("Choose photos").setInputFiles(files);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.reload();
    for (const f of files) await expect(page.getByRole("img", { name: f.name })).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "Download all" }).click();
    const link = page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ });
    await expect(link).toBeVisible({ timeout: 90_000 });

    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    const dir = await mkdtemp(join(tmpdir(), "afters-zip-"));
    const zipPath = join(dir, "event.zip");
    await download.saveAs(zipPath);
    const names = execFileSync("unzip", ["-Z1", zipPath]).toString().split("\n").filter(Boolean).sort();
    expect(names).toEqual(["first.png", "second.png"]);
    for (const f of files) {
      const entry = execFileSync("unzip", ["-p", zipPath, f.name], { maxBuffer: 10_000_000 });
      expect(sha(entry)).toBe(sha(f.buffer));
    }

    // Signed out goes to sign-in; a signed-in non-member goes home. Never JSON, never a storage URL.
    const anon = await browser.newContext();
    const out = await anon.request.get(`/api/events/${eventId}/zip`, { maxRedirects: 0 });
    expect(out.status()).toBe(302);
    const outLoc = new URL(out.headers().location);
    expect(outLoc.pathname + outLoc.search).toBe(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
    await anon.close();
    // A signed-in non-member is sent home.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, `e2e-zip-other-${Date.now()}@example.com`);
    await finishProfile(otherPage, "Nobody");
    await expect(otherPage.getByRole("button", { name: "That’s me" })).toBeHidden();
    const nonMember = await other.request.get(`/api/events/${eventId}/zip`, { maxRedirects: 0 });
    expect(nonMember.status()).toBe(302);
    expect(new URL(nonMember.headers().location).pathname).toBe("/");
    await other.close();
  } finally {
    await cleanup(admin, eventId);
  }
});

test("zip states: not while pending, failed shows Try again", async ({ page }) => {
  test.setTimeout(180_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-zipstate-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Zoe");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Zip state night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  const zipJobs = async () => {
    const { data } = await admin.from("jobs").select("id, status").eq("type", "build_zip").eq("payload->>event_id", eventId).order("id");
    return data ?? [];
  };

  // Jobs the app creates are due at once, and the worker running beside the tests polls every 3 s: it could claim
  // one and publish a zip before the test looks (that was the flake). Push each new job an hour out the moment it
  // exists, polling fast, so the worker leaves it alone and nothing is published after cleanup.
  const parkNewJob = (count: number) => expect.poll(async () => {
    await admin.from("jobs").update({ run_after: new Date(Date.now() + 3600_000).toISOString() })
      .eq("type", "build_zip").eq("payload->>event_id", eventId).eq("status", "queued");
    return (await zipJobs()).length;
  }, { intervals: [50] }).toBe(count);

  try {
    await page.getByLabel("Choose photos").setInputFiles([{ name: "only.png", mimeType: "image/png", buffer: png(10, 200, 10) }]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole("img", { name: "only.png" })).toBeVisible({ timeout: 60_000 });

    // Pending: a queued job an hour out, so the worker leaves it alone.
    const { data: inserted, error } = await admin.from("jobs").insert({
      type: "build_zip", payload: { event_id: eventId }, run_after: new Date(Date.now() + 3600_000).toISOString(),
    }).select("id").single();
    expect(error).toBeNull();
    await page.reload();
    await expect(page.getByRole("button", { name: /^Zipping \d+ photos?…$/ })).toBeDisabled();
    await expect(page.getByText("You can leave this page")).toBeVisible();
    for (const name of ["Download all", "Make a new zip", "Try again"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }

    // Enqueue-failure banner.
    await page.goto(`/events/${eventId}?error=zip`);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't start the zip. Please try again." })).toBeVisible();

    // Failed: the error and a Try again button; clicking it enqueues a new job.
    await admin.from("jobs").update({ status: "failed", error: "test" }).eq("id", inserted!.id);
    await page.reload();
    await expect(page.getByText("The zip didn’t finish. Your photos are fine.")).toBeVisible();
    // In-flight guard: hold the server-action POST and check the button is disabled meanwhile.
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const handler = async (route: Route) => {
      const req = route.request();
      if (req.method() !== "POST" || !("next-action" in req.headers())) return route.fallback();
      await held;
      await route.continue();
    };
    await page.route(`**/events/${eventId}*`, handler);
    try {
      const retry = page.getByRole("button", { name: "Try again" });
      await retry.click();
      await expect(retry).toBeDisabled();
      expect(await zipJobs()).toHaveLength(1);
      release();
      await parkNewJob(2);
    } finally {
      release();
      await page.unroute(`**/events/${eventId}*`, handler);
    }

    // Ready: a done job with its zip object in storage. "Make a new zip" enqueues one new job and shows Zipping.
    await admin.from("jobs").delete().eq("type", "build_zip").eq("payload->>event_id", eventId);
    const { data: done } = await admin.from("jobs").insert({ type: "build_zip", status: "done", payload: { event_id: eventId } })
      .select("id").single();
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });
    await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/${done!.id}.zip`, Body: Buffer.from("zip") }));
    await page.reload();
    await expect(page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).toBeVisible();
    expect(await zipJobs()).toHaveLength(1);
    await page.getByRole("button", { name: "Make a new zip" }).click();
    await parkNewJob(2);
    // The redirect shows the new state straight away; the next refresh is 3 s later.
    await expect(page.getByRole("button", { name: /^Zipping \d+ photos?…$/ })).toBeDisabled();
  } finally {
    await cleanup(admin, eventId);
  }
});

test("a zip stuck for over 10 minutes shows Taking a while and can be retried; refresh pauses while hidden", async ({ page }) => {
  test.setTimeout(120_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-zipstuck-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Zack");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Zip stuck night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  const zipJobs = async () => {
    const { data } = await admin.from("jobs").select("id, status").eq("type", "build_zip").eq("payload->>event_id", eventId).order("id");
    return data ?? [];
  };
  const pushOut = () => admin.from("jobs").update({ run_after: new Date(Date.now() + 3600_000).toISOString() })
    .eq("type", "build_zip").eq("payload->>event_id", eventId).eq("status", "queued");

  try {
    await page.getByLabel("Choose photos").setInputFiles([{ name: "only.png", mimeType: "image/png", buffer: png(90, 90, 200) }]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole("img", { name: "only.png" })).toBeVisible({ timeout: 60_000 });

    // Fresh pending job: Zipping, and the page refreshes by itself every 3 s.
    const hourOut = new Date(Date.now() + 3600_000).toISOString();
    const { data: fresh } = await admin.from("jobs").insert({ type: "build_zip", payload: { event_id: eventId }, run_after: hourOut })
      .select("id").single();
    await page.reload();
    await expect(page.getByRole("button", { name: /^Zipping \d+ photos?…$/ })).toBeDisabled();
    const refreshes: string[] = [];
    page.on("request", (r) => { if (r.method() === "GET" && r.url().includes("_rsc=")) refreshes.push(r.url()); });
    await expect.poll(() => refreshes.length, { timeout: 10_000 }).toBeGreaterThan(0);

    // Hidden tab: no refreshes. (document.visibilityState is faked; the page's own timer does the rest.)
    const setVisibility = (state: "hidden" | "visible") => page.evaluate((s) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    await setVisibility("hidden");
    await page.waitForTimeout(500);
    const before = refreshes.length;
    await page.waitForTimeout(7_000);
    expect(refreshes.length).toBe(before);
    // Back in view: it catches up straight away.
    await setVisibility("visible");
    await expect.poll(() => refreshes.length).toBeGreaterThan(before);

    // Stuck: the only job is queued, 11 minutes old, and parked so the worker ignores it.
    await admin.from("jobs").delete().eq("id", fresh!.id);
    const { data: old, error } = await admin.from("jobs").insert({
      type: "build_zip", payload: { event_id: eventId }, run_after: hourOut,
      created_at: new Date(Date.now() - 11 * 60_000).toISOString(),
    }).select("id").single();
    expect(error).toBeNull();
    await page.reload();
    await expect(page.getByText("Taking a while")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Zipping \d+ photos?…$/ })).toHaveCount(0);
    expect(await zipJobs()).toHaveLength(1);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: /^Zipping \d+ photos?…$/ })).toBeDisabled();
    await expect.poll(async () => (await zipJobs()).length).toBe(2);
    expect((await zipJobs())[1].id).toBeGreaterThan(old!.id);
    await pushOut();

    // The new job is fresh, so the page is no longer stuck and nothing more was enqueued. The real worker may
    // already have finished that job (it can claim it before pushOut parks it), so the page shows either
    // "Zipping" or a ready zip; both mean the retry worked. (Loosened in 1.8i fixes B: see the PR.)
    await page.reload();
    await expect(page.getByText("Taking a while")).toBeHidden();
    await expect(page.getByRole("button", { name: /^Zipping \d+ photos?…$/ }).or(page.getByRole("button", { name: "Make a new zip" }))).toBeVisible();
    expect(await zipJobs()).toHaveLength(2);
  } finally {
    await cleanup(admin, eventId);
  }
});

// Fresh event with the signed-in user as a member. Returns its id.
async function newZipEvent(page: import("@playwright/test").Page, tag: string) {
  await signIn(page, `e2e-zip${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Zia");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Zip ${tag} night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

test("a zip made before newer photos says how many are missing, and Make a new zip is the main button", async ({ page }) => {
  test.setTimeout(240_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  const eventId = await newZipEvent(page, "stale");
  const zipJobs = async () => {
    const { data } = await admin.from("jobs").select("id, status").eq("type", "build_zip").eq("payload->>event_id", eventId).order("id");
    return data ?? [];
  };
  try {
    await page.getByLabel("Choose photos").setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: png(200, 90, 30) }]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole("img", { name: "a.png" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Download all" }).click();
    await expect(page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).toBeVisible({ timeout: 90_000 });
    // Fresh zip: nothing is missing, and Upload stays the main button.
    await expect(page.getByText(/This zip is missing/)).toHaveCount(0);

    await page.getByLabel("Choose photos").setInputFiles([
      { name: "b.png", mimeType: "image/png", buffer: png(10, 90, 230) },
      { name: "c.png", mimeType: "image/png", buffer: png(10, 230, 90) },
    ]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.reload();
    for (const n of ["b.png", "c.png"]) await expect(page.getByRole("img", { name: n })).toBeVisible({ timeout: 60_000 });

    await expect(page.getByText("This zip is missing 2 newer photos.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Make a new zip" })).toHaveClass(/btn-primary/);
    await expect(page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).not.toHaveClass(/btn-primary/);
    expect(await zipJobs()).toHaveLength(1); // nothing was rebuilt on its own

    await page.getByRole("button", { name: "Make a new zip" }).click();
    await expect.poll(async () => (await zipJobs()).length).toBe(2);
    // The worker builds it; the page then shows nothing missing.
    await expect(page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText(/This zip is missing/)).toHaveCount(0);
  } finally {
    await cleanup(admin, eventId);
  }
});

test.describe("an iPhone", () => {
  test.use(IPHONE);
  test("phone action bar: no button text wraps in any zip state", async ({ page }) => {
    test.setTimeout(180_000);
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    await admin.storage.createBucket(process.env.S3_BUCKET!);
    const eventId = await newZipEvent(page, "phone");
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });
    // Every control in the bar fits on one line and is a comfortable tap target.
    const fits = async () => {
      // Only what is shown: since 1.6lb the zip states are computer-only (hidden on a phone, which saves to the phone
      // instead), and the Save button's progress line is for screen readers only (sr-only).
      const boxes = await page.getByTestId("event-actions").locator("button, a, p").evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && !(el.getAttribute("role") === "status" && el.classList.contains("sr-only"))).map((el) => {
        const r = el.getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 28;
        return { tag: el.tagName, text: el.textContent, h: r.height, w: r.width, wraps: el.scrollHeight > el.clientHeight + 1,
          overflows: el.scrollWidth > el.clientWidth + 1,
          lines: el.tagName === "P" ? Math.round(r.height / lineHeight) : 1 };
      }));
      expect(boxes.length).toBeGreaterThan(1);
      for (const b of boxes) {
        expect(b.wraps, `${b.text} wraps`).toBe(false);
        expect(b.overflows, `${b.text} runs off sideways`).toBe(false);
        expect(b.lines, `${b.text} is one line`).toBe(1);
        expect(b.h, `${b.text} height`).toBeLessThanOrEqual(56);
        if (b.tag !== "P") expect(b.h, `${b.text} tap target`).toBeGreaterThanOrEqual(44);
        expect(b.w, `${b.text} within the screen`).toBeLessThanOrEqual(362);
      }
    };
    try {
      await expect(page.getByText("Nothing to save yet")).toBeVisible();
      await fits();

      await page.getByLabel("Choose photos").setInputFiles([{ name: "p.png", mimeType: "image/png", buffer: png(70, 70, 70) }]);
      await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
      await page.reload();
      await expect(page.getByRole("img", { name: "p.png" })).toBeVisible({ timeout: 60_000 });
      await fits(); // none

      // ready: a done job made after the photo, with its zip in storage.
      const { data: ready } = await admin.from("jobs").insert({ type: "build_zip", status: "done", payload: { event_id: eventId } }).select("id").single();
      await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/${ready!.id}.zip`, Body: Buffer.from("zip") }));
      await page.reload();
      // Since 1.6lb a phone never shows the zip states: the Save to phone button stays, and the bar still fits.
      await expect(page.getByRole("button", { name: "Save 1 photo to your phone" })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).toBeHidden();
      await fits();

      // stale: the latest done job is older than the photo.
      await admin.from("jobs").update({ created_at: new Date(Date.now() - 3600_000).toISOString() }).eq("id", ready!.id);
      await page.reload();
      await expect(page.getByText("This zip is missing 1 newer photo.")).toBeHidden();
      await expect(page.getByRole("button", { name: "Save 1 photo to your phone" })).toBeVisible();
      await fits();
    } finally {
      await cleanup(admin, eventId);
    }
  });
});

test("Select 2 of 3 photos: the selection zip holds exactly those 2; Cancel and Escape clear the ticks", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-select-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Sel");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Select night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;

  try {
    const files = [
      { name: "one.png", mimeType: "image/png", buffer: patternPng((x) => (x < 16 ? 20 : 235)) },
      { name: "two.png", mimeType: "image/png", buffer: patternPng((_, y) => (y < 16 ? 20 : 235)) },
      { name: "three.png", mimeType: "image/png", buffer: patternPng((x, y) => ((x >> 3) + (y >> 3)) % 2 ? 20 : 235) },
    ];
    await page.getByLabel("Choose photos").setInputFiles(files);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(3);
    await page.reload();
    for (const f of files) await expect(page.getByRole("img", { name: new RegExp(f.name) })).toBeVisible({ timeout: 60_000 });

    const photo = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });
    // Cancel clears the ticks.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await photo("one.png").click();
    await expect(photo("one.png")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("selection-bar").getByRole("status").filter({ hasText: /selected/ })).toHaveText("1 selected"); // read out, not shown (1.6le)
    await page.getByTestId("selection-bar").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("selection-bar")).toBeHidden();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(photo("one.png")).toHaveAttribute("aria-pressed", "false");
    // Escape leaves Select mode too, and tapping a photo then opens the viewer again.
    await photo("one.png").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("selection-bar")).toBeHidden();
    await photo("one.png").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Tick two (one ticked twice is unticked again), then download them.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await photo("one.png").click();
    await photo("two.png").click();
    await photo("three.png").click();
    await photo("two.png").click();
    await expect(page.getByTestId("selection-bar").getByRole("status").filter({ hasText: /selected/ })).toHaveText("2 selected"); // read out, not shown (1.6le)
    await page.getByRole("button", { name: "Download 2 photos" }).click();
    await expect(page).toHaveURL(/\?selection=\d+$/);
    await expect(page.getByTestId("selection-bar")).toBeHidden(); // leaving Select mode after the request
    // The state is in the one download button (1.8o), not in a grey box at the top.
    const link = page.getByRole("link", { name: "Save 2 photos (zip)" });
    await expect(link).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("event-actions").getByText(/^Made \d\d:\d\d · original photos$/)).toBeVisible();
    await expect(page.getByText(/Your 2 photos are ready/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Download all/ })).toHaveCount(0); // the button now shows the selection

    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    expect(download.suggestedFilename()).toMatch(/\(2 photos\)\.zip$/);
    const dir = await mkdtemp(join(tmpdir(), "afters-sel-"));
    const zipPath = join(dir, "selection.zip");
    await download.saveAs(zipPath);
    const names = execFileSync("unzip", ["-Z1", zipPath]).toString().split("\n").filter(Boolean).sort();
    expect(names).toEqual(["one.png", "three.png"]);
    for (const f of [files[0], files[2]]) {
      expect(sha(execFileSync("unzip", ["-p", zipPath, f.name], { maxBuffer: 10_000_000 }))).toBe(sha(f.buffer));
    }

    // "Download all" is untouched: no event zip was made, and the selection is never served as one.
    const jobId = new URL(page.url()).searchParams.get("selection")!;
    await page.getByRole("link", { name: "Choose again" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("button", { name: "Download all 3 photos" })).toBeVisible();
    // Another member can't fetch this person's selection zip, even with the job id.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, `e2e-select-other-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(otherPage, "Oth");
    await joinRegulars(otherPage);
    const theirs = await other.request.get(`/api/events/${eventId}/zip?job=${jobId}`, { maxRedirects: 0 });
    expect(theirs.status()).toBe(302);
    expect(theirs.headers().location).toContain(`/events/${eventId}?error=download`);
    await otherPage.goto(`/events/${eventId}?selection=${jobId}`);
    await expect(otherPage.getByRole("heading", { name: /Select night/ })).toBeVisible(); // the page has rendered
    await expect(otherPage.getByRole("link", { name: /^Save \d+ photos? \(zip\)$/ })).toHaveCount(0); // not their zip
    await other.close();
  } finally {
    await cleanup(admin, eventId);
  }
});

test("person albums: filter by uploader, frame numbers stay, one download button per person, reload, invalid by", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-album-a-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Ann");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Album night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  const other = await browser.newContext();

  try {
    const mine = [
      { name: "ann1.png", mimeType: "image/png", buffer: patternPng((x) => (x < 16 ? 20 : 235)) },
      { name: "ann2.png", mimeType: "image/png", buffer: patternPng((_, y) => (y < 16 ? 20 : 235)) },
    ];
    const bobs = [{ name: "bob1.png", mimeType: "image/png", buffer: patternPng((x, y) => ((x >> 3) + (y >> 3)) % 2 ? 20 : 235) }];
    await page.getByLabel("Choose photos").setInputFiles(mine);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);

    const otherPage = await other.newPage();
    await signIn(otherPage, `e2e-album-b-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(otherPage, "Bob");
    await joinRegulars(otherPage);
    await otherPage.goto(`/events/${eventId}`);
    await expect(otherPage.getByRole("heading", { name: /Album night/ })).toBeVisible();
    await otherPage.getByLabel("Choose photos").setInputFiles(bobs);
    await expect(otherPage.locator('li[data-status="done"]')).toHaveCount(1, { timeout: 30_000 });

    await page.reload();
    for (const f of [...mine, ...bobs]) await expect(page.getByRole("img", { name: new RegExp(f.name) })).toBeVisible({ timeout: 60_000 });
    const frame = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("img", { name: new RegExp(name) }) }).locator("[data-frame-number]");
    const bobFrame = await frame("bob1.png").getAttribute("data-frame-number");
    expect(bobFrame).toBe("3"); // uploaded last, so frame 3 of the event

    const filter = page.getByRole("group", { name: "Photos by" });
    await expect(filter.getByRole("link", { name: "Everyone, 3 photos" })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("button", { name: "Download all 3 photos" })).toBeVisible(); // Everyone: the event zip

    // Bob's album: only Bob's photo, still frame 3. Survives a reload.
    await filter.getByRole("link", { name: "Bob, 1 photo" }).click();
    await expect(page.getByRole("button", { name: "Download Bob’s 1 photo" })).toBeVisible();
    await expect(page).toHaveURL(/\?by=[0-9a-f-]{36}$/);
    await expect(page.getByRole("img")).toHaveCount(1);
    await expect(page.getByRole("img", { name: /bob1\.png/ })).toBeVisible();
    await expect(frame("bob1.png")).toHaveAttribute("data-frame-number", "3");
    await page.reload();
    await expect(page.getByRole("img")).toHaveCount(1);
    await expect(filter.getByRole("link", { name: "Bob, 1 photo" })).toHaveAttribute("aria-current", "true");

    // Mine: only Ann's two, frames 1 and 2.
    await filter.getByRole("link", { name: "Ann (you), 2 photos" }).click();
    await expect(page).toHaveURL(/\?by=me$/);
    await expect(page.getByRole("img", { name: /ann/ })).toHaveCount(2);
    await expect(page.getByRole("img", { name: /bob1/ })).toHaveCount(0);
    await expect(filter.getByRole("link", { name: "Ann (you), 2 photos" })).toHaveAttribute("aria-current", "true");
    expect([await frame("ann1.png").getAttribute("data-frame-number"), await frame("ann2.png").getAttribute("data-frame-number")].sort()).toEqual(["1", "2"]);
    await page.goBack();
    await expect(page).toHaveURL(/\?by=[0-9a-f-]{36}$/);
    await expect(page.getByRole("img", { name: /bob1\.png/ })).toBeVisible();
    await page.goForward();

    // The one download button reads "Download your 2 photos": exactly Ann's two, and the filter stays on the redirect.
    await page.getByRole("button", { name: "Download your 2 photos" }).click();
    await expect(page).toHaveURL(/\?by=me&selection=\d+$/);
    await expect(page.getByRole("img", { name: /ann/ })).toHaveCount(2);
    const link = page.getByRole("link", { name: "Save 2 photos (zip)" });
    await expect(link).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("event-actions").getByText(/^Made \d\d:\d\d · original photos$/)).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    const dir = await mkdtemp(join(tmpdir(), "afters-album-"));
    const zipPath = join(dir, "album.zip");
    await download.saveAs(zipPath);
    const names = execFileSync("unzip", ["-Z1", zipPath]).toString().split("\n").filter(Boolean).sort();
    expect(names).toEqual(["ann1.png", "ann2.png"]);

    // An unknown or malformed ?by= shows Everyone.
    for (const by of ["nonsense", "33333333-3333-3333-3333-333333333333"]) {
      await page.goto(`/events/${eventId}?by=${by}`);
      await expect(page.getByRole("img")).toHaveCount(3);
      await expect(filter.getByRole("link", { name: "Everyone, 3 photos" })).toHaveAttribute("aria-current", "true");
    }
  } finally {
    await other.close();
    await cleanup(admin, eventId);
  }
});

test.describe("Select mode on the desktop and with overlays", () => {
  test("the bar doesn't cover the last row; Escape with the menu open leaves Select mode alone", async ({ page }) => {
    test.setTimeout(180_000);
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    await admin.storage.createBucket(process.env.S3_BUCKET!);
    await page.setViewportSize({ width: 1280, height: 420 });
    await signIn(page, `e2e-selbar-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Bar");
    await joinRegulars(page);
    await page.getByLabel("Title").fill(`Bar night ${Date.now()}`);
    await page.getByLabel("Date").fill("2026-12-22");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    const eventId = page.url().split("/").pop()!;
    try {
      await page.getByLabel("Choose photos").setInputFiles([
        { name: "one.png", mimeType: "image/png", buffer: patternPng((x) => (x < 16 ? 20 : 235)) },
        { name: "two.png", mimeType: "image/png", buffer: patternPng((_, y) => (y < 16 ? 20 : 235)) },
      ]);
      await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
      await page.reload();
      await expect(page.getByRole("img", { name: /one\.png/ })).toBeVisible({ timeout: 60_000 });
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const tile = (await page.getByRole("region", { name: "Photos" }).locator("[data-status]").last().boundingBox())!;
      const bar = (await page.getByTestId("selection-bar").boundingBox())!;
      expect(tile.y + tile.height).toBeLessThanOrEqual(bar.y);

      // Escape while the menu dialog is open belongs to the menu: Select mode stays.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "All events" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(page.getByTestId("selection-bar")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("selection-bar")).toBeHidden();
    } finally {
      await cleanup(admin, eventId);
    }
  });
});
