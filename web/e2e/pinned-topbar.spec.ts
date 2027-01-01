// 1.8u (owner pick, 27 Dec): on a phone the top bar stays at the top while the page scrolls, so the menu button is
// always reachable. In the Google app on iOS a reload left the page 60 px down with the bar out of reach.
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { IPHONE, expectVisible, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
test.use({ viewport: { width: 390, height: 844 } });

test("the phone top bar stays reachable when the page is scrolled, and stays under the viewer", async ({ page }) => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const g = await makeGroup(db, `Pin ${Date.now()}`, [["Pin night", "2026-12-22", []]]);
  const eventId = g.eventIds[0];
  const email = `e2e-pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Viewer");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  await db.from("photos").insert(Array.from({ length: 30 }, (_, i) => ({ event_id: eventId, uploader_id: link!.user!.id,
    storage_key: `x/${eventId}/${i}`, sha256: `${eventId}-${i}`, status: "ready", thumb_key: `x/${eventId}/${i}-thumb`, original_filename: `p${i}.jpg` })));
  await page.goto(`/events/${eventId}`);

  const bar = page.getByTestId("topbar").filter({ visible: true });
  const menu = page.getByRole("button", { name: "All events" });
  // A little way down (what the Google app leaves after a reload) and far down: the bar is still at the top.
  for (const y of [60, 1000]) {
    await page.evaluate((y) => window.scrollTo(0, y), y);
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(y);
    expect((await bar.boundingBox())!.y).toBe(0);
    await expectVisible(menu);
  }
  await menu.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // The photo viewer covers it.
  await page.getByRole("img", { name: /^p\d+\.jpg, by Viewer$/ }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const covered = await bar.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(b.left + 30, b.top + b.height / 2));
  });
  expect(covered).toBe(true);
});

test.describe("on a phone (by device)", () => {
  test.use(IPHONE);
  // Select mode on a phone: the two-row action bar must not show above the shorter Select bar (owner screenshots, 27 Dec).
  test("in Select mode on a phone nothing of the bottom action bar shows above the Select bar", async ({ page }) => {
    const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    const g = await makeGroup(db, `Sel ${Date.now()}`, [["Sel night", "2026-12-22", []]]);
    const eventId = g.eventIds[0];
    const email = `e2e-sel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    await signIn(page, email, `/signin?next=/join/${g.code}`);
    await finishProfile(page, "Viewer");
    await page.getByRole("button", { name: /^Join / }).click();
    await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
    const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
    await db.from("photos").insert(Array.from({ length: 6 }, (_, i) => ({ event_id: eventId, uploader_id: link!.user!.id,
      storage_key: `x/${eventId}/${i}`, sha256: `${eventId}-${i}`, status: "ready", thumb_key: `x/${eventId}/${i}-thumb`, original_filename: `s${i}.jpg` })));
    await page.goto(`/events/${eventId}`);
    const upload = page.getByTestId("event-actions").getByRole("button", { name: "Upload photos" });
    await expect(upload).toBeVisible();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.getByTestId("selection-bar")).toBeVisible();
    await expect(upload).toBeHidden();
    await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
    await expect(upload).toBeVisible();
  });
});
