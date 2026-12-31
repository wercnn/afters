// The loading placeholder must sit where the loaded page does (task 1.8l). The placeholder is what the server
// streams first; with JavaScript off the swap script never runs, so that render stays on screen and can be measured.
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { IPHONE_UA, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const TOLERANCE = 8;
type Box = { x: number; y: number; width: number; height: number };

const sizes = {
  phone: { viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA, hasTouch: true, isMobile: true, chrome: "topbar" },
  desktop: { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false, chrome: "sidebar" },
} as const;

async function boxes(page: Page, chrome: string, withFrame: boolean) {
  const one = async (selector: string): Promise<Box> => {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`${selector} not found`);
    return box;
  };
  return {
    chrome: await one(`[data-testid="${chrome}"]`),
    title: await one(`main [data-testid="page-title"]`),
    frame: withFrame ? await one(`main [role="listitem"]`) : null,
  };
}

async function measure(browser: Browser, storageState: Awaited<ReturnType<BrowserContext["storageState"]>>,
  path: string, size: (typeof sizes)[keyof typeof sizes], javaScriptEnabled: boolean) {
  const withFrame = path.includes("/events/");
  const context = await browser.newContext({ ...size, storageState, javaScriptEnabled });
  try {
    const page = await context.newPage();
    await page.goto(path, { waitUntil: "domcontentloaded" });
    // Loaded: wait for the real heading. Placeholder: wait for the aria-busy main.
    await page.locator(javaScriptEnabled ? "main:not([aria-busy])" : "main[aria-busy=true]").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    return await boxes(page, size.chrome, withFrame);
  } finally { await context.close(); }
}

function near(a: Box, b: Box, keys: (keyof Box)[], label: string) {
  for (const k of keys) expect(Math.abs(a[k] - b[k]), `${label}.${k}: placeholder ${a[k]} vs loaded ${b[k]}`).toBeLessThanOrEqual(TOLERANCE);
}

test("placeholders line up with the loaded event and group pages", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const stamp = Date.now();
  let eventId: string | undefined;
  try {
    await signIn(page, `e2e-loading-${stamp}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Nia");
    await joinRegulars(page);
    await page.getByLabel("Title").fill("Loading night");
    await page.getByLabel("Date").fill("2027-08-08");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    eventId = page.url().split("/").pop()!;
    // Bare photo rows (no files) by another uploader: ready with a thumb key, so the grid draws frames, the Select row
    // and the "Photos by" row, as it does for a real event.
    // Two uploaders, as at a real event: on a phone the "Photos by" row then wraps to two lines (as the placeholder
    // expects) whatever the font metrics; locally and in CI it used to sit right at the edge.
    const rows = Array.from({ length: 6 }, (_, i) => ({
      event_id: eventId, uploader_id: i < 4 ? "11111111-1111-1111-1111-111111111111" : "22222222-2222-2222-2222-222222222222",
      storage_key: `x/${eventId}/${i}`, sha256: `${eventId}-${i}`, status: "ready", thumb_key: `x/${eventId}/${i}-thumb`,
    }));
    expect((await admin.from("photos").insert(rows)).error).toBeNull();
    const groupPath = new URL((await page.getByRole("link", { name: /^The Regulars/ }).first().getAttribute("href"))!, page.url()).pathname;
    const storageState = await page.context().storageState();

    for (const [name, size] of Object.entries(sizes)) {
      for (const path of [`/events/${eventId}`, groupPath]) {
        const label = `${name} ${path.split("/")[1]}`;
        const loading = await measure(browser, storageState, path, size, false);
        const loaded = await measure(browser, storageState, path, size, true);
        near(loading.chrome, loaded.chrome, ["x", "y", "width", "height"], `${label} chrome`);
        near(loading.title, loaded.title, ["x", "y"], `${label} title`);
        if (path.includes("/events/")) {
          expect(loading.frame, `${label}: placeholder frame`).not.toBeNull();
          expect(loaded.frame, `${label}: loaded frame`).not.toBeNull();
          near(loading.frame!, loaded.frame!, ["x", "y", "width"], `${label} first frame`);
        }
      }
    }
  } finally {
    if (eventId) await admin.from("events").delete().eq("id", eventId);
  }
});
