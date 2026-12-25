import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { signIn, waitForCodeTemplate } from "./helpers";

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
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

test("Download all builds a zip with exactly the uploaded originals", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);

  await signIn(page, `e2e-zip-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await page.getByLabel("What should friends call you?").fill("Zed");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Join The Regulars" }).click();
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
    await expect(page.getByText("Preparing zip…")).toBeVisible();
    const link = page.getByRole("link", { name: "Download all (zip)" });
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

    // A signed-in non-member gets 404.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, `e2e-zip-other-${Date.now()}@example.com`);
    await otherPage.getByLabel("What should friends call you?").fill("Nobody");
    await otherPage.getByRole("button", { name: "Continue" }).click();
    await expect(otherPage.getByRole("button", { name: "Continue" })).toBeHidden();
    expect((await other.request.get(`/api/events/${eventId}/zip`, { maxRedirects: 0 })).status()).toBe(404);
    await other.close();
  } finally {
    const { data: left } = await admin.from("photos").select("id").eq("event_id", eventId);
    const ids = (left ?? []).map((p) => p.id);
    if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("events").delete().eq("id", eventId);
  }
});
