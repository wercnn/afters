// Throwaway: 1.8q speed measurement. Not committed. 100 generated photos (1000 px webp, about 110 KB each), phone
// size, simulated 4G; records time to the first photos, image MB and requests, first view and after scrolling down.
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { writeFileSync } from "node:fs";
import { test } from "@playwright/test";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
const SIDE = Number(process.env.SPEED_SIDE || 1000);
const s3 = () => new S3Client({ endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! } });
const NETS = { "fast 4G": { down: 9000, up: 1500, rtt: 60 }, "slow 4G": { down: 1600, up: 750, rtt: 150 } };

test("speed", async ({ page }) => {
  test.setTimeout(600_000);
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const g = await makeGroup(db, "Speed crew", [["Speed night", "2026-12-20", []]]);
  const eventId = g.eventIds[0];
  const email = `speed-${Date.now()}@example.com`;
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Eren");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\//);
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const me = link!.user!.id;
  const rows = [];
  for (let i = 0; i < 100; i++) {
    const img = await sharp({ create: { width: 1000, height: 750, channels: 3, background: { r: 120, g: 90, b: 70 }, noise: { type: "gaussian", mean: 90 + (i % 7) * 15, sigma: 60 } } })
      .blur(1.5).resize(SIDE, SIDE, { fit: "inside" }).webp({ quality: 80 }).toBuffer();
    const key = `events/${eventId}/thumbs/p${i}.webp`;
    await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key, Body: img, ContentType: "image/webp" }));
    rows.push({ event_id: eventId, uploader_id: me, storage_key: `events/${eventId}/originals/p${i}`, sha256: `${eventId}-${i}`, status: "ready", thumb_key: key, original_filename: `p${i}.jpg`, width: 4000, height: 3000 });
  }
  await db.from("photos").insert(rows);
  await page.setViewportSize({ width: 390, height: 844 });
  const out: Record<string, unknown> = { side: SIDE };
  for (const [name, n] of Object.entries(NETS)) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.clearBrowserCache");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: n.rtt, downloadThroughput: (n.down * 1024) / 8, uploadThroughput: (n.up * 1024) / 8 });
    let bytes = 0, imgs = 0;
    cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; });
    page.on("requestfinished", (r) => { if (r.resourceType() === "image") imgs++; });
    const t0 = Date.now();
    await page.goto(`/events/${eventId}`, { waitUntil: "commit" });
    const frames = page.getByRole("region", { name: "Photos" }).locator("img");
    // First photos: the first 6 (two rows on a phone) have loaded.
    await page.waitForFunction(() => { const im = [...document.querySelectorAll('[aria-label="Photos"] img')].slice(0, 6) as HTMLImageElement[]; return im.length === 6 && im.every((i) => i.complete && i.naturalWidth > 0); }, null, { timeout: 300_000 });
    const first = Date.now() - t0;
    await page.waitForLoadState("networkidle");
    const view = { ms: Date.now() - t0, mb: +(bytes / 1e6).toFixed(2), images: imgs };
    // Scroll to the bottom, as someone looking through the whole event.
    for (let y = 0; y < 30; y++) { await page.mouse.wheel(0, 900); await page.waitForTimeout(150); }
    await page.waitForLoadState("networkidle");
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Photos"] img')].every((i) => (i as HTMLImageElement).complete), null, { timeout: 300_000 });
    out[name] = { firstPhotosMs: first, firstView: view, allPhotos: { ms: Date.now() - t0, mb: +(bytes / 1e6).toFixed(2), images: imgs, count: await frames.count() } };
    await cdp.detach();
  }
  writeFileSync(`/private/tmp/claude-501/-Users-eren-code-afters/2c67e62a-8914-4845-839d-44cfc8f27bd9/scratchpad/speed/speed-${SIDE}.json`, JSON.stringify(out, null, 2));
  await db.from("events").delete().eq("id", eventId);
  await db.from("groups").delete().eq("id", g.id);
});
