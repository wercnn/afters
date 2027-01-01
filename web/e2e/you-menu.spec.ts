// The "you" menu (1.8yg): your initials as a button at the top right; the panel has your name and email, Change name and Sign out.
// Sign out and Change name themselves are in signout.spec.ts and edit.spec.ts; this file is the open/close behaviour and the layout.
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { IPHONE, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function setup(page: Page, tag: string) {
  await signIn(page, `e2e-you-${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Nina");
  await joinRegulars(page);
}
const button = (page: Page) => page.getByRole("button", { name: "Your account" });
const panelOf = (page: Page) => page.getByRole("dialog", { name: "Your account" });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("desktop: open, then Escape, an outside click and a second press all close it; focus goes in and back", async ({ page }) => {
  await setup(page, "desk");
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
  await button(page).click();
  const panel = panelOf(page);
  await expect(button(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByText("Nina", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Change name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveAttribute("aria-expanded", "false");
  // Outside click: closes, and the click does not reach the page underneath (the URL stays).
  const url = page.url();
  await button(page).click();
  await expect(panel).toBeVisible();
  await page.mouse.click(400, 400);
  await expect(panel).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  expect(page.url()).toBe(url);
  // Tab stays inside the panel.
  await button(page).click();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
  expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  // Shift+Tab from the first item wraps to the last.
  await panel.getByRole("button", { name: "Change name" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(panel.getByRole("button", { name: /Sign out/ })).toBeFocused();
});

test("Change name: Escape closes only the form, not the panel", async ({ page }) => {
  await setup(page, "esc");
  await button(page).click();
  const panel = panelOf(page);
  await panel.getByRole("button", { name: "Change name" }).click();
  await expect(panel.getByLabel("Your name", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel.getByLabel("Your name", { exact: true })).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "Change name" })).toBeFocused();
});

test("the group menu's footer is one row: the member count and Invite friends", async ({ page }) => {
  await setup(page, "foot");
  const side = page.getByTestId("sidebar");
  await expect(side.getByText("Sign out")).toHaveCount(0);
  await expect(side.getByText("Change name")).toHaveCount(0);
  await expect(side.getByText(/Signed in as/)).toHaveCount(0);
  const count = (await side.getByText(/\d+ members?/).boundingBox())!;
  const invite = (await side.getByRole("button", { name: "Invite friends" }).boundingBox())!;
  expect(Math.abs(count.y + count.height / 2 - (invite.y + invite.height / 2))).toBeLessThan(6);
  expect(invite.x).toBeGreaterThan(count.x + count.width);
});

test("1280 px: the button is at the top right and does not overlap a long event title", async ({ page }) => {
  await setup(page, "title");
  await page.getByLabel("Title").fill(`A very long event name to run the title right up to the button ${"x".repeat(10)} ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  try {
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toBeVisible();
    const b = (await button(page).boundingBox())!;
    const vp = page.viewportSize()!;
    expect(b.x + b.width).toBeGreaterThan(vp.width - 40);
    // Compare against the title's text, not its padded box: every line's right edge stops short of the button.
    const right = await title.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return Math.max(...Array.from(r.getClientRects()).map((x) => x.right)); });
    expect(right).toBeLessThanOrEqual(b.x);
  } finally {
    await createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!).from("events").delete().eq("id", eventId);
  }
});

test.describe("phone", () => {
  test.use({ ...IPHONE, isMobile: true });

  test("the button is in the top bar; Back closes the panel, and the page stays; it fits at 390 px", async ({ page }) => {
    await setup(page, "phone");
    const url = page.url();
    const bar = page.getByTestId("topbar");
    await expect(bar.getByRole("button", { name: "Your account" })).toBeVisible();
    await button(page).tap();
    const panel = panelOf(page);
    await expect(panel.getByRole("button", { name: "Change name" })).toBeFocused();
    expect(await noSideScroll(page)).toBe(true);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await panel.getByRole("button", { name: "Change name" }).tap();
    expect(await noSideScroll(page)).toBe(true);
    await expect(panel.getByLabel("Your name", { exact: true })).toBeInViewport({ ratio: 1 });
    await page.goBack();
    await expect(panel).toHaveCount(0);
    expect(page.url()).toBe(url);
    await expect(button(page)).toBeFocused();
  });
});

// The upload pill and panel are fixed at z-30; the you menu is drawn above them (it is portalled out of the pinned bar).
const PUTS = "**/originals/**";
const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
async function stallUpload(page: Page) {
  await page.getByLabel("Title").fill(`You menu night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  await page.route(PUTS, () => {});
  await page.getByLabel("Choose photos").setInputFiles({ name: "stall.png", mimeType: "image/png", buffer: TINY_PNG });
  await expect(page.getByText(/going up/).first()).toBeVisible();
  return eventId;
}
const cleanup = (id: string) => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!).from("events").delete().eq("id", id);

test("1280 px: the panel is drawn above the upload corner panel", async ({ page }) => {
  await setup(page, "z1280");
  const id = await stallUpload(page);
  try {
    await button(page).click();
    const b = (await panelOf(page).boundingBox())!;
    const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[role=dialog]")?.getAttribute("aria-label"), [b.x + b.width / 2, b.y + 10]);
    expect(top).toBe("Your account");
    // Whatever the uploader has on screen, a click outside the you panel is swallowed by the backdrop.
    const corner = page.getByRole("region", { name: "Uploads" });
    await expect(corner).toBeVisible(); // the test sets up a stalled upload, so the corner panel must be there
    const c = (await corner.boundingBox())!;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute("data-testid"), [c.x + c.width / 2, c.y + c.height / 2]);
    expect(hit).toBe("you-backdrop");
  } finally { await cleanup(id); }
});

test.describe("phone, uploading", () => {
  test.use({ ...IPHONE, isMobile: true });

  test("a tap on the upload pill while the panel is open only closes the panel", async ({ page }) => {
    await setup(page, "pill");
    const id = await stallUpload(page);
    try {
      const pill = page.getByRole("button", { name: /Uploading/ });
      if (!(await pill.isVisible())) await page.getByRole("button", { name: /Close/ }).first().tap(); // the uploader list goes to its pill
      await expect(pill).toBeVisible();
      const p = (await pill.boundingBox())!;
      await button(page).tap();
      await expect(panelOf(page)).toBeVisible();
      await page.touchscreen.tap(p.x + p.width / 2, p.y + p.height / 2);
      await expect(panelOf(page)).toHaveCount(0);
      await expect(page.getByRole("dialog", { name: "Uploads" })).toHaveCount(0);
      await expect(pill).toBeVisible();
    } finally { await cleanup(id); }
  });
});
