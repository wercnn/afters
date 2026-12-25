import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function createEvent(page: Page, title: string, date: string) {
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Date").fill(date);
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}

test("sidebar, chips and the slide-in menu move between events", async ({ page }) => {
  test.setTimeout(90_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const ids: string[] = [];
  const stamp = Date.now();
  const older = `Older night ${stamp}`;
  const newer = `Newer night ${stamp}`;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, `e2e-nav-${stamp}@example.com`, "/signin?next=/join/seedinvite01");
    await page.getByLabel("What should friends call you?").fill("Nia");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Join The Regulars" }).click();
    await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
    ids.push(await createEvent(page, older, "2031-01-05"));
    await page.getByRole("link", { name: "New event" }).click() // the shell has no group link; this lands on the group page;
    ids.push(await createEvent(page, newer, "2031-02-06"));

    // Desktop: sidebar lists both, newest first, the current one is marked.
    const sidebar = page.locator("aside");
    await expect(sidebar.getByRole("link", { name: new RegExp(newer) })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: new RegExp(older) })).not.toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: new RegExp(older) })).toContainText("5 Jan, No photos yet");
    await expect(sidebar.getByRole("link", { name: "Invite friends" })).toBeVisible();
    await sidebar.getByRole("link", { name: new RegExp(older) }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${ids[0]}$`));
    await expect(page.getByRole("heading", { name: older })).toBeVisible();
    await sidebar.getByRole("link", { name: "New event" }).click();
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}#new-event$/);

    // Phone: chips switch events.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/events/${ids[0]}`);
    const chips = page.locator("main").locator("xpath=preceding-sibling::div[contains(@class,'lg:hidden')]");
    await expect(chips.getByRole("link", { name: older })).toHaveAttribute("aria-current", "page");
    await chips.getByRole("link", { name: newer }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${ids[1]}$`));
    await expect(chips.getByRole("link", { name: newer })).toHaveAttribute("aria-current", "page");

    // Menu: opens, lists events, Escape closes and focus returns; overlay tap closes too.
    const menuButton = page.getByRole("button", { name: "All events" });
    await menuButton.click();
    const dialog = page.getByRole("dialog", { name: "The Regulars" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: new RegExp(older) })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close menu" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menuButton).toBeFocused();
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
