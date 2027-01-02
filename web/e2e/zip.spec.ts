import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { IPHONE, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

// Bounded steps (as edit.spec): a hang fails at its own step, not at the test timeout.
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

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
const parkers = new Map<string, () => void>(); // event id -> stop its background parker (see rowsEvent)
async function cleanup(admin: SupabaseClient, eventId: string) {
  parkers.get(eventId)?.();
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

// Fresh event with the signed-in user as a member.
async function newZipEvent(page: Page, tag: string, name = "Zia") {
  const email = `e2e-zip${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`; // random too: parallel repeats can start in the same millisecond
  await signIn(page, email, "/signin?next=/join/seedinvite01");
  await finishProfile(page, name);
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Zip ${tag} night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return { eventId: page.url().split("/").pop()!, email };
}
const newAdmin = async () => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  return admin;
};
const s3 = () => new S3Client({
  endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
});
const bar = (page: Page) => page.getByTestId("event-actions");
const names = (zipPath: string) => execFileSync("unzip", ["-Z1", zipPath]).toString().split("\n").filter(Boolean).sort();
async function saveZip(download: import("@playwright/test").Download, tag: string) {
  const zipPath = join(await mkdtemp(join(tmpdir(), `afters-${tag}-`)), "x.zip");
  await download.saveAs(zipPath);
  return zipPath;
}

test("Download everyone: Preparing, then the zip starts by itself with exactly the originals; a new photo makes the next press build a new one", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = await newAdmin();
  const { eventId } = await newZipEvent(page, "all");
  const jobs = async () => (await admin.from("jobs").select("id").eq("type", "build_zip").eq("payload->>event_id", eventId)).data ?? [];
  try {
    const files = [
      { name: "first.png", mimeType: "image/png", buffer: png(200, 30, 30) },
      { name: "second.png", mimeType: "image/png", buffer: png(30, 30, 200) },
    ];
    await page.getByLabel("Choose photos").setInputFiles(files);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(2);
    await page.reload();
    for (const f of files) await expect(page.getByRole("img", { name: f.name })).toBeVisible({ timeout: 60_000 });

    const button = bar(page).getByRole("button", { name: "Download 2 photos" });
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), button.click()]);
    const again = bar(page).getByRole("button", { name: "Download 2 photos" });
    await expect(again).toHaveAttribute("data-state", "done"); // the tick (it goes back after 3 s, so check it first)
    await expect(page.getByRole("status").filter({ hasText: "Download started" })).toBeAttached();
    const zipPath = await saveZip(download, "all");
    expect(names(zipPath)).toEqual(["first.png", "second.png"]);
    for (const f of files) expect(sha(execFileSync("unzip", ["-p", zipPath, f.name], { maxBuffer: 10_000_000 }))).toBe(sha(f.buffer));
    // One more press gets the same file.
    await Promise.all([page.waitForEvent("download"), again.click()]);
    expect(await jobs()).toHaveLength(1);

    // A current zip downloads at once on a fresh page (no job); a new photo makes the next press build a new one, unasked.
    await page.reload();
    await Promise.all([page.waitForEvent("download"), bar(page).getByRole("button", { name: "Download 2 photos" }).click()]);
    expect(await jobs()).toHaveLength(1);
    await page.getByLabel("Choose photos").setInputFiles([{ name: "third.png", mimeType: "image/png", buffer: patternPng((x, y) => ((x >> 2) + (y >> 2)) % 2 ? 20 : 235) }]);
    await expect(page.locator('li[data-status="done"]')).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole("img", { name: "third.png" })).toBeVisible({ timeout: 60_000 });
    const [second] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), bar(page).getByRole("button", { name: "Download 3 photos" }).click()]);
    expect(names(await saveZip(second, "all3"))).toEqual(["first.png", "second.png", "third.png"]);
    expect(await jobs()).toHaveLength(2);

    // The zip route: signed out goes to sign-in, a signed-in non-member goes home. Never JSON, never a storage URL.
    const anon = await browser.newContext();
    const out = await anon.request.get(`/api/events/${eventId}/zip`, { maxRedirects: 0 });
    expect(out.status()).toBe(302);
    const outLoc = new URL(out.headers().location);
    expect(outLoc.pathname + outLoc.search).toBe(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
    await anon.close();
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

// Photos as rows (no files): the button's states are driven by parked jobs, so the worker never touches them.
async function rowsEvent(page: Page, tag: string, count: number) {
  const admin = await newAdmin();
  const { eventId, email } = await newZipEvent(page, tag);
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const uploader = link!.user!.id;
  const addPhotos = (from: number, to: number) => admin.from("photos").insert(Array.from({ length: to - from }, (_, i) => ({
    event_id: eventId, uploader_id: uploader, storage_key: `x/${eventId}/${from + i}`, sha256: `${eventId}-${from + i}`, status: "ready",
    thumb_key: `x/${eventId}/${from + i}-thumb`, original_filename: `p${from + i}.jpg` })));
  await addPhotos(0, count);
  const jobs = async () => (await admin.from("jobs").select("id, status").eq("type", "build_zip").eq("payload->>event_id", eventId).order("id")).data ?? [];
  // Park every new job an hour out the moment it exists, so the worker beside the tests leaves it alone. The worker
  // polls every 3 s, so a parker that only started after the press let it claim the job now and then (a "done" job with
  // no zip reads as gone, and the next press made a second, unparked one). This loop runs from the start, every 10 ms.
  let parking = true;
  parkers.set(eventId, () => { parking = false; });
  void (async () => {
    while (parking) {
      await admin.from("jobs").update({ run_after: new Date(Date.now() + 3600_000).toISOString() }).eq("type", "build_zip")
        .eq("payload->>event_id", eventId).eq("status", "queued").lt("run_after", new Date(Date.now() + 1800_000).toISOString());
      await new Promise((r) => setTimeout(r, 10));
    }
  })();
  const park = (n: number) => expect.poll(async () => {
    await admin.from("jobs").update({ run_after: new Date(Date.now() + 3600_000).toISOString() }).eq("type", "build_zip")
      .eq("payload->>event_id", eventId).eq("status", "queued");
    return (await jobs()).length;
  }, { intervals: [50] }).toBe(n);
  const finish = async (id: number) => {
    await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/${id}.zip`, Body: Buffer.from("zip") }));
    await admin.from("jobs").update({ status: "done" }).eq("id", id);
  };
  await page.goto(`/events/${eventId}`);
  return { admin, eventId, addPhotos, jobs, park, finish };
}

test("one press: Preparing (double press has one effect), the download starts when the zip is done, reload reuses it", async ({ page }) => {
  test.setTimeout(120_000);
  const { admin, eventId, jobs, park, finish } = await rowsEvent(page, "prep", 3);
  try {
    const button = bar(page).getByRole("button", { name: "Download 3 photos" });
    // Hold the first request for 1.2 s, so the fill grows while asking and then across the moment "preparing" arrives.
    let held = false;
    await page.route(`**/events/${eventId}*`, async (route) => {
      const req = route.request();
      if (req.method() === "POST" && "next-action" in req.headers() && !held) { held = true; await new Promise((r) => setTimeout(r, 1200)); }
      await route.continue();
    });
    await button.dblclick();
    // The fill only ever grows while preparing, also when "asking" turns into "preparing" (the job is parked meanwhile).
    const fill = bar(page).locator('button[aria-label^="Download"] span[aria-hidden="true"][class*="bg-ink"]');
    const widths: number[] = [];
    await Promise.all([park(1), (async () => {
      for (let i = 0; i < 30; i++) { widths.push(await fill.evaluate((e) => e.getBoundingClientRect().width)); await page.waitForTimeout(100); }
    })()]);
    await page.unroute(`**/events/${eventId}*`);
    expect(widths[5], "the fill grew while asking").toBeGreaterThan(widths[0]);
    for (let i = 1; i < widths.length; i++) expect(widths[i], `fill at sample ${i}: ${widths.join(", ")}`).toBeGreaterThanOrEqual(widths[i - 1]);
    const busy = bar(page).getByRole("button", { name: "Download 3 photos" });
    await expect(busy).toBeDisabled();
    await expect(busy).toHaveAttribute("aria-busy", "true");
    expect(await jobs()).toHaveLength(1);
    // Ticking photos is another set: back to an idle button for that set (and another photo set can start its own).
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: /^p0\.jpg/ }).click();
    await page.getByRole("button", { name: /^p1\.jpg/ }).click();
    await expect(bar(page).getByRole("button", { name: "Download 2 ticked photos" })).toBeEnabled();
    await page.getByRole("button", { name: /^p1\.jpg/ }).click();
    await page.getByRole("button", { name: /^p0\.jpg/ }).click();
    await expect(bar(page).getByRole("button", { name: "Download 0 ticked photos" })).toBeDisabled(); // nothing ticked
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toBeEnabled(); // reset, not "Preparing"
    await bar(page).getByRole("button", { name: "Download 3 photos" }).click(); // joins the job in flight
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toBeDisabled();
    expect(await jobs()).toHaveLength(1);
    // The zip finishes while the page is open: the download starts by itself.
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), finish((await jobs())[0].id)]);
    expect(download.suggestedFilename()).toBeTruthy();
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toHaveAttribute("data-state", "done");

    // The page was closed while preparing (the job is put back to queued), then the zip finished: the next press
    // downloads it at once, and no second job is made.
    const id = (await jobs())[0].id;
    await admin.from("jobs").update({ status: "queued", run_after: new Date(Date.now() + 3600_000).toISOString() }).eq("id", id);
    await page.reload();
    await finish(id);
    await Promise.all([page.waitForEvent("download"), bar(page).getByRole("button", { name: "Download 3 photos" }).click()]);
    expect(await jobs()).toHaveLength(1);
  } finally {
    await cleanup(admin, eventId);
  }
});

test("a failed zip says so and pressing again retries; Taking a while after 10 minutes; a failed request shows an error", async ({ page }) => {
  test.setTimeout(120_000);
  const { admin, eventId, jobs, park } = await rowsEvent(page, "fail", 2);
  try {
    const press = () => bar(page).getByRole("button", { name: "Download 2 photos" }).click();
    await press();
    await park(1);
    await expect(bar(page).getByRole("button", { name: "Download 2 photos" })).toBeDisabled();
    await admin.from("jobs").update({ status: "failed", error: "test" }).eq("id", (await jobs())[0].id);
    await expect(page.getByRole("alert").filter({ hasText: "The zip didn’t finish. Your photos are fine." })).toBeVisible({ timeout: 10_000 });
    await press(); // retry
    await park(2);
    await expect(bar(page).getByRole("button", { name: "Download 2 photos" })).toBeDisabled();
    await expect(page.getByText("The zip didn’t finish")).toBeHidden();
    // Pending for over 10 minutes: Taking a while, and the button can be pressed again for a new zip.
    await admin.from("jobs").update({ created_at: new Date(Date.now() - 11 * 60_000).toISOString() }).eq("id", (await jobs())[1].id);
    await expect(page.getByText("Taking a while. Your photos are fine.")).toBeVisible({ timeout: 10_000 });
    await press();
    await park(3);
    // The request itself failing (network down) is a clear message, not a stuck button.
    await admin.from("jobs").delete().eq("type", "build_zip").eq("payload->>event_id", eventId);
    await page.reload();
    await page.route(`**/events/${eventId}*`, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await press();
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t start that download" })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "Download 2 photos" })).toBeEnabled();
  } finally {
    await cleanup(admin, eventId);
  }
});

test("a failed download of ticked photos keeps Select and the ticks, so it can be tried again (1.8yc)", async ({ page }) => {
  test.setTimeout(120_000);
  const { admin, eventId } = await rowsEvent(page, "failtick", 3);
  try {
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: /^p0\.jpg/ }).click();
    await page.getByRole("button", { name: /^p1\.jpg/ }).click();
    await page.route(`**/events/${eventId}*`, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await bar(page).getByRole("button", { name: "Download 2 ticked photos" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t start that download" })).toBeVisible();
    await page.waitForTimeout(3500); // longer than the tick would have stayed
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^p0\.jpg/ })).toHaveAttribute("aria-pressed", "true");
    await expect(bar(page).getByRole("button", { name: "Download 2 ticked photos" })).toBeEnabled(); // can try again
  } finally {
    await cleanup(admin, eventId);
  }
});

test("when the status check keeps failing the button is given back with a message, and a press reuses the job", async ({ page }) => {
  test.setTimeout(120_000);
  const { admin, eventId, jobs, park } = await rowsEvent(page, "poll", 2);
  try {
    await bar(page).getByRole("button", { name: "Download 2 photos" }).click();
    await park(1);
    await expect(bar(page).getByRole("button", { name: "Download 2 photos" })).toBeDisabled();
    await page.route(`**/events/${eventId}*`, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t check on the download. Try again." })).toBeVisible({ timeout: 25_000 });
    await page.unroute(`**/events/${eventId}*`);
    await bar(page).getByRole("button", { name: "Download 2 photos" }).click(); // pressable; joins the job in flight
    await expect(bar(page).getByRole("button", { name: "Download 2 photos" })).toBeDisabled();
    expect(await jobs()).toHaveLength(1);
  } finally {
    await cleanup(admin, eventId);
  }
});

test("at 1280 the buttons line up with the Photos by chips and nothing on that row moves (Everyone, a person, Select 0/1/3, busy, done, reset, an error)", async ({ page }) => {
  test.setTimeout(180_000);
  const { admin, eventId, park, finish, jobs } = await rowsEvent(page, "align", 3);
  try {
    // Seven more people with a photo each, so the chips wrap onto a second line beside the bar.
    for (let i = 0; i < 7; i++) {
      const { data: u } = await admin.auth.admin.createUser({ email: `e2e-align-${i}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`, email_confirm: true });
      await admin.from("profiles").update({ display_name: `Bartholomew ${i}` }).eq("id", u.user!.id);
      await admin.from("photos").insert({ event_id: eventId, uploader_id: u.user!.id, storage_key: `x/${eventId}/o${i}`, sha256: `${eventId}-o${i}`,
        status: "ready", thumb_key: `x/${eventId}/o${i}-thumb`, original_filename: `o${i}.jpg` });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/events/${eventId}`);
    // The download button or link, whatever the count.
    const download = () => bar(page).locator('button[aria-label^="Download"], a[aria-label^="Download"]');
    const chip = page.getByRole("link", { name: /^Everyone/ });
    const header = page.locator("main > header");
    const chips = page.getByRole("group", { name: "Photos by" }); // all the chips: the bar lines up with its last line
    await expect(download()).toBeVisible();
    const still = async () => {
      await page.evaluate(() => window.scrollTo(0, 0)); // ticking a photo far down scrolls the page
      const [b, c, g, h] = [(await download().boundingBox())!, (await chip.boundingBox())!, (await chips.boundingBox())!, (await header.boundingBox())!];
      expect(Math.abs(b.y + b.height - (g.y + g.height)), "button bottom vs chips bottom").toBeLessThanOrEqual(1);
      return { chipY: Math.round(c.y), headerH: Math.round(h.height), width: Math.round(b.width), left: Math.round(b.x) };
    };
    const idle = await still();
    expect((await chips.boundingBox())!.height, "the chips wrap onto two lines").toBeGreaterThan(60);
    const same = async (what: string) => expect(await still(), what).toEqual(idle);
    // A person (3 photos) and back.
    await chips.getByRole("link", { name: /^Zia/ }).click();
    await expect(bar(page).getByRole("button", { name: "Download your 3 photos" })).toBeVisible();
    await same("a person");
    await chip.click();
    await expect(download()).toHaveAttribute("aria-label", "Download 10 photos");
    // Select with 0, 1 and 3 ticked.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(download()).toHaveAttribute("aria-label", "Download 0 ticked photos");
    await same("Select, 0 ticked");
    await page.getByRole("button", { name: /^p0\.jpg/ }).click();
    await expect(download()).toHaveAttribute("aria-label", "Download photo");
    await same("Select, 1 ticked");
    await page.getByRole("button", { name: /^p1\.jpg/ }).click();
    await page.getByRole("button", { name: /^p2\.jpg/ }).click();
    await expect(download()).toHaveAttribute("aria-label", "Download 3 ticked photos");
    await same("Select, 3 ticked");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(download()).toHaveAttribute("aria-label", "Download 10 photos");
    // Press: busy (the words don't change), then done (a tick), then back to the arrow after about 3 s.
    await download().click();
    await park(1);
    await expect(download()).toBeDisabled();
    await expect(download()).toHaveAttribute("aria-busy", "true");
    await expect(download()).toContainText("Download (10)");
    await same("busy");
    await finish((await jobs())[0].id);
    await expect(download()).toHaveAttribute("data-state", "done", { timeout: 20_000 });
    await same("done");
    await expect(download()).not.toHaveAttribute("data-state", "done", { timeout: 10_000 });
    await same("after the tick went back");
    // A second press still gets the ready file at once: no new job.
    await Promise.all([page.waitForEvent("download"), download().click()]);
    expect(await jobs()).toHaveLength(1);
    // A person, and an error on the Select row (the message is clear of Select).
    await page.goto(`/events/${eventId}?by=me`);
    await expect(bar(page).getByRole("button", { name: "Download your 3 photos" })).toBeVisible();
    await same("a person, reloaded");
    await page.route(`**/events/${eventId}*`, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await download().click();
    const message = page.getByRole("alert").filter({ hasText: "Couldn’t start that download" });
    await expect(message).toBeVisible();
    await same("an error");
    const [m, sel] = [(await message.boundingBox())!, (await page.getByRole("button", { name: "Select", exact: true }).boundingBox())!];
    expect(sel.x - (m.x + m.width)).toBeGreaterThanOrEqual(12);
  } finally {
    await cleanup(admin, eventId);
  }
});

test("Everyone with a new photo after a zip builds a new one; one photo is a plain link, never a job; over 500 is refused", async ({ page }) => {
  test.setTimeout(120_000);
  const { admin, eventId, addPhotos, jobs, park, finish } = await rowsEvent(page, "one", 2);
  try {
    const { data: job } = await admin.from("jobs").insert({ type: "build_zip", payload: { event_id: eventId } }).select("id").single();
    await admin.from("jobs").update({ run_after: new Date(Date.now() + 3600_000).toISOString() }).eq("id", job!.id);
    await finish(job!.id);
    await addPhotos(2, 3); // a photo newer than the zip
    await page.reload();
    await bar(page).getByRole("button", { name: "Download 3 photos" }).click();
    await park(2);
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toBeDisabled();

    // One ticked photo: "Download photo", a link to its original. No zip job.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: /^p2\.jpg/ }).click();
    const link = bar(page).getByRole("link", { name: "Download photo" });
    await expect(link).toHaveAttribute("href", /^\/api\/photos\/[0-9a-f-]{36}\/download$/);
    expect(await jobs()).toHaveLength(2);
    // A computer has no bottom Select bar: Cancel is where Select was.
    await expect(page.getByTestId("selection-bar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    // 501 of someone's photos: too many for one zip. Everyone has no cap.
    await addPhotos(3, 504);
    await page.goto(`/events/${eventId}?by=me`);
    await expect(bar(page).getByRole("button", { name: "Download your 504 photos" })).toBeDisabled();
    await expect(page.getByText("Too many to zip at once (500 max). Use Select.")).toBeVisible();
    await page.goto(`/events/${eventId}`);
    await expect(bar(page).getByRole("button", { name: "Download 504 photos" })).toBeEnabled();
  } finally {
    await cleanup(admin, eventId);
  }
});

test("the download button scrolls away with the header (laptop and narrow window), in the same place; signed out goes to sign-in", async ({ page }) => {
  // Owner bug, 1 Jan: the stuck bar carried its page-coloured box over the photos. The bar no longer sticks.
  test.setTimeout(120_000);
  const { admin, eventId, jobs } = await rowsEvent(page, "sticky", 40);
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const w of [1280, 800]) {
      await page.setViewportSize({ width: w, height: 700 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const download = bar(page).getByRole("button", { name: "Download 40 photos" });
      await expect.poll(() => bar(page).evaluate((el) => getComputedStyle(el.parentElement!).position)).toBe("relative"); // hydrated: a computer
      const rest = (await download.boundingBox())!;
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(300);
      const y = await page.evaluate(() => Math.round(window.scrollY));
      const scrolled = (await download.boundingBox())!;
      expect(Math.abs(scrolled.y - (rest.y - y))).toBeLessThanOrEqual(1); // moved with the page, not held on screen
      expect(scrolled.y + scrolled.height).toBeLessThan(0);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    // Session gone while the page is open: the press goes to sign-in (and back here), no job.
    await page.context().clearCookies();
    await bar(page).getByRole("button", { name: "Download 40 photos" }).click();
    await expect(page).toHaveURL(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
    expect(await jobs()).toHaveLength(0);
  } finally {
    await cleanup(admin, eventId);
  }
});

test("phone action bar: no button text wraps, and a finished zip changes nothing (still one Save button, no zip)", async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  // An iPhone, not a desktop Chrome at phone width (1.8w: saving follows the device).
  const page = await (await browser.newContext(IPHONE)).newPage();
  const { eventId } = await newZipEvent(page, "phone");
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

    // A finished zip: a done job made after the photo, with its zip in storage.
    const { data: ready } = await admin.from("jobs").insert({ type: "build_zip", status: "done", payload: { event_id: eventId } }).select("id").single();
    await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/${ready!.id}.zip`, Body: Buffer.from("zip") }));
    await page.reload();
    // Since 1.6lb a phone never shows the zip states: the Save to phone button stays, and the bar still fits.
    await expect(page.getByRole("button", { name: "Save 1 photo to your phone" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Download|^Preparing/ })).toBeHidden();
    expect((await admin.from("jobs").select("id").eq("type", "build_zip").eq("payload->>event_id", eventId)).data).toHaveLength(1);
    await fits();
  } finally {
    await cleanup(admin, eventId);
  }
});


test("Select 2 of 3 photos: the zip holds exactly those 2; Cancel and Escape clear the ticks; there is no Select bar", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = await newAdmin();
  const { eventId } = await newZipEvent(page, "select", "Sel");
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
    // Cancel clears the ticks, and the button goes back to everyone.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.getByTestId("selection-bar")).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: "Download 0 ticked photos" })).toBeDisabled(); // not "Download 3 photos"
    await photo("one.png").click();
    await expect(photo("one.png")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("status").filter({ hasText: /selected/ })).toHaveText("1 selected");
    await expect(bar(page).getByRole("link", { name: "Download photo" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toBeVisible();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(photo("one.png")).toHaveAttribute("aria-pressed", "false");
    // Escape leaves Select mode too, and tapping a photo then opens the viewer again.
    await photo("one.png").click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
    await photo("one.png").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Download photo" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // Tick three, untick one: "Download 2 photos" in the action bar; there is no Select bar.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    for (const n of ["one.png", "two.png", "three.png", "two.png"]) await photo(n).click();
    await expect(page.getByRole("status").filter({ hasText: /selected/ })).toHaveText("2 selected");
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), bar(page).getByRole("button", { name: "Download 2 ticked photos" }).click()]);
    expect(download.suggestedFilename()).toMatch(/\(2 photos\)\.zip$/);
    const zipPath = await saveZip(download, "sel");
    expect(names(zipPath)).toEqual(["one.png", "three.png"]);
    for (const f of [files[0], files[2]]) expect(sha(execFileSync("unzip", ["-p", zipPath, f.name], { maxBuffer: 10_000_000 }))).toBe(sha(f.buffer));
    // No event zip was made. Pressing the same set again reuses this selection zip (no new job).
    expect((await admin.from("jobs").select("id").eq("type", "build_zip").eq("payload->>event_id", eventId)).data).toHaveLength(0);
    const sels = async () => (await admin.from("jobs").select("id").eq("type", "build_selection_zip").eq("payload->>event_id", eventId)).data ?? [];
    expect(await sels()).toHaveLength(1);
    await expect(bar(page).getByRole("button", { name: "Download 2 ticked photos" })).toHaveAttribute("data-state", "done");
    await Promise.all([page.waitForEvent("download"), bar(page).getByRole("button", { name: "Download 2 ticked photos" }).click()]);
    // 1.8yc (owner, 1 Jan): after the tick's 3 s the ticks clear and Select ends; the button shows the whole event again.
    await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toContainText("Download (3)");
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0); // Select has ended
    // Another member can't fetch this person's selection zip, even with the job id.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, `e2e-select-other-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(otherPage, "Oth");
    await joinRegulars(otherPage);
    const theirs = await other.request.get(`/api/events/${eventId}/zip?job=${(await sels())[0].id}`, { maxRedirects: 0 });
    expect(theirs.status()).toBe(302);
    expect(theirs.headers().location).toContain(`/events/${eventId}?error=download`);
    await other.close();
  } finally {
    await cleanup(admin, eventId);
  }
});

test("person albums: filter by uploader, frame numbers stay, one download button per person, reload, invalid by", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const admin = await newAdmin();
  const { eventId } = await newZipEvent(page, "album", "Ann");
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
    await expect(otherPage.getByRole("heading", { name: /Zip album night/ })).toBeVisible();
    await otherPage.getByLabel("Choose photos").setInputFiles(bobs);
    await expect(otherPage.locator('li[data-status="done"]')).toHaveCount(1, { timeout: 30_000 });

    await page.reload();
    for (const f of [...mine, ...bobs]) await expect(page.getByRole("img", { name: new RegExp(f.name) })).toBeVisible({ timeout: 60_000 });
    const frame = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("img", { name: new RegExp(name) }) }).locator("[data-frame-number]");
    expect(await frame("bob1.png").getAttribute("data-frame-number")).toBe("3"); // uploaded last, so frame 3 of the event

    const filter = page.getByRole("group", { name: "Photos by" });
    await expect(filter.getByRole("link", { name: "Everyone, 3 photos" })).toHaveAttribute("aria-current", "true");
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toBeVisible(); // Everyone: the event zip

    // Bob's album: only Bob's photo, still frame 3. One photo is a plain link to the original. Survives a reload.
    await filter.getByRole("link", { name: "Bob, 1 photo" }).click();
    await expect(bar(page).getByRole("link", { name: "Download photo" })).toHaveAttribute("href", /^\/api\/photos\/[0-9a-f-]{36}\/download$/);
    await expect(page).toHaveURL(/\?by=[0-9a-f-]{36}$/);
    await expect(page.getByRole("img")).toHaveCount(1);
    await expect(frame("bob1.png")).toHaveAttribute("data-frame-number", "3");
    await page.reload();
    await expect(page.getByRole("img")).toHaveCount(1);
    await expect(filter.getByRole("link", { name: "Bob, 1 photo" })).toHaveAttribute("aria-current", "true");

    // Mine: only Ann's two, frames 1 and 2.
    await filter.getByRole("link", { name: "Ann (you), 2 photos" }).click();
    await expect(page).toHaveURL(/\?by=me$/);
    await expect(page.getByRole("img", { name: /ann/ })).toHaveCount(2);
    await expect(page.getByRole("img", { name: /bob1/ })).toHaveCount(0);
    expect([await frame("ann1.png").getAttribute("data-frame-number"), await frame("ann2.png").getAttribute("data-frame-number")].sort()).toEqual(["1", "2"]);
    await page.goBack();
    await expect(page.getByRole("img", { name: /bob1\.png/ })).toBeVisible();
    await page.goForward();

    // "Download your 2 photos": exactly Ann's two. The filter stays.
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), bar(page).getByRole("button", { name: "Download your 2 photos" }).click()]);
    expect(names(await saveZip(download, "album"))).toEqual(["ann1.png", "ann2.png"]);
    await expect(page).toHaveURL(/\?by=me$/);
    // Another person: the button resets to that person.
    await filter.getByRole("link", { name: "Everyone, 3 photos" }).click();
    await expect(bar(page).getByRole("button", { name: "Download 3 photos" })).toBeEnabled();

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
test.describe("Select bar on a wide phone-type window (an iPad), and with overlays", () => {
  test.use(IPHONE);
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
