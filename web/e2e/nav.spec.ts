import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { IPHONE, finishProfile, joinRegulars, SEED_GROUP_ID, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function createEvent(page: Page, title: string, date: string) {
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Date").fill(date);
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

// Polls the page while `settle` waits for the new content: the chrome must be visible at every sample.
async function expectChromeThroughout(page: Page, testId: string, settle: () => Promise<void>) {
  let done = false;
  let samples = 0;
  const bad: string[] = [];
  const watcher = (async () => {
    while (!done) {
      // React hides the old tree (display: none) while the skeleton shows, so look for any visible match.
      const visible = await page.locator(`[data-testid="${testId}"]:visible`).count().then((n) => n > 0).catch(() => false);
      samples++;
      if (!visible) bad.push(`sample ${samples}`);
      await page.waitForTimeout(10);
    }
  })();
  try { await settle(); } finally { done = true; await watcher; }
  expect(samples).toBeGreaterThan(0);
  expect(bad).toEqual([]);
}

// The 390 px part is a narrow computer window on purpose: it checks the width-driven layout (top bar and menu), not a device.
test("sidebar and the slide-in menu move between events", async ({ page }) => {
  test.setTimeout(90_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const ids: string[] = [];
  const stamp = Date.now();
  const older = `Older night ${stamp}`;
  const newer = `Newer night ${stamp}`;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, `e2e-nav-${stamp}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Nia");
    await joinRegulars(page);
    await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
    ids.push(await createEvent(page, older, "2027-06-05"));
    // "New event" in the sidebar goes to the group page, where the new-event form is.
    await page.getByRole("link", { name: "New event" }).click();
    ids.push(await createEvent(page, newer, "2027-07-06"));

    // Desktop: sidebar lists both, newest first, the current one is marked.
    const sidebar = page.getByTestId("sidebar");
    await expect(sidebar.getByRole("link", { name: new RegExp(newer) })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: new RegExp(older) })).not.toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: new RegExp(older) })).toContainText("5 Jun, No photos yet");
    await expect(sidebar.getByRole("button", { name: "Invite friends" })).toBeVisible();
    await sidebar.getByRole("link", { name: new RegExp(older) }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${ids[0]}$`));
    await expect(page.getByRole("heading", { name: older })).toBeVisible();
    await sidebar.getByRole("link", { name: "New event" }).click();
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}#new-event$/);

    // Chrome stays: while switching events, a sidebar is on screen at every sample (the real one or its skeleton).
    await sidebar.getByRole("link", { name: new RegExp(newer) }).click();
    await expectChromeThroughout(page, "sidebar", () => expect(page.getByRole("heading", { name: newer })).toBeVisible());

    // Phone: the top bar stays while the menu switches events (the menu is the only event list).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/events/${ids[0]}`);
    await expect(page.getByRole("heading", { name: older })).toBeVisible();
    await expect(page.getByRole("link", { name: newer })).toHaveCount(0);
    await page.getByRole("button", { name: "All events" }).click();
    await page.getByRole("dialog", { name: "The Regulars" }).getByRole("link", { name: new RegExp(newer) }).click();
    await expectChromeThroughout(page, "topbar", () => expect(page.getByRole("heading", { name: newer })).toBeVisible({ timeout: 20_000 }));
    await expect(page).toHaveURL(new RegExp(`/events/${ids[1]}$`));
    // PR #64 review: the menu left no history entry behind, so one Back goes to the event we came from.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/events/${ids[0]}$`));
    await expect(page.getByRole("heading", { name: older })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/events/${ids[1]}$`));
    await expect(page.getByRole("heading", { name: newer })).toBeVisible();

    // Menu: opens, lists events, Escape closes and focus returns; overlay tap closes too.
    const menuButton = page.getByRole("button", { name: "All events" });
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    await menuButton.click();
    const dialog = page.getByRole("dialog", { name: "The Regulars" });
    await expect(dialog).toBeVisible();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");
    await expect(dialog.getByRole("link", { name: new RegExp(older) })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close menu" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menuButton).toBeFocused();
    await expect(menuButton).toHaveAttribute("aria-expanded", "false");
    // The initials badge is decoration: screen readers must not read it out as letters.
    await expect(page.locator('[data-testid="topbar"]:visible span[aria-hidden="true"]')).toHaveCount(1);
    await menuButton.click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(370, 400);
    await expect(dialog).toBeHidden();

    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  } finally {
    if (ids.length) await admin.from("events").delete().in("id", ids);
  }
});

// 1.8i: the group name is a link to the group page (members, invite link, New event), in the sidebar and the top bar.
// The 390 px part is a narrow computer window on purpose: the top bar follows the width, not the device.
test("the group name links to the group page, in the sidebar and in the phone top bar", async ({ page }) => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  let eventId = "";
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, `e2e-nav-name-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Gus");
    await joinRegulars(page);
    eventId = await createEvent(page, `Name link night ${Date.now()}`, "2027-08-08");
    const group = new RegExp(`/groups/${SEED_GROUP_ID}$`);

    await page.getByTestId("sidebar").getByRole("link", { name: "The Regulars", exact: true }).click();
    await expect(page).toHaveURL(group);
    await page.goto(`/events/${eventId}`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("topbar").getByRole("link", { name: "The Regulars", exact: true }).click();
    await expect(page).toHaveURL(group);

    // The menu's copy of the name is a link too.
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "All events" }).click();
    await page.getByRole("dialog", { name: "The Regulars" }).getByRole("link", { name: "The Regulars", exact: true }).click();
    await expect(page).toHaveURL(group);
  } finally {
    if (eventId) await admin.from("events").delete().eq("id", eventId);
  }
});

// 1.8i shared full-screen helper: Back closes the slide-in menu and stays on the page; a double Close does not leave it.
test("phone menu: Back closes it, and a double Close stays on the page", async ({ browser }) => {
  const page = await (await browser.newContext(IPHONE)).newPage();
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  let eventId = "";
  try {
    await signIn(page, `e2e-nav-back-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Bo");
    await joinRegulars(page);
    eventId = await createEvent(page, `Menu back night ${Date.now()}`, "2027-09-09");
    const here = new RegExp(`/events/${eventId}$`);
    const menuButton = page.getByRole("button", { name: "All events" });
    const dialog = page.getByRole("dialog", { name: "The Regulars" });

    await menuButton.click();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(here);
    await expect(menuButton).toBeFocused();

    await menuButton.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close menu" }).evaluate((b: HTMLElement) => { b.click(); b.click(); });
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(here);
  } finally {
    if (eventId) await admin.from("events").delete().eq("id", eventId);
  }
});
