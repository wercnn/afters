// "Invite friends" in the sidebar and the phone menu (1.8k): copy on desktop, share sheet on phones, never leaves the page.
import { expect, test, type Page } from "@playwright/test";
import { expectVisible, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function setup(page: Page, tag: string) {
  await signIn(page, `e2e-invite-${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Ivy");
  await joinRegulars(page);
}

test("desktop: Invite friends copies the link, announces it, and stays on the page", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Even where navigator.share exists, desktop copies.
  await page.addInitScript(() => { (window as unknown as { __shared: unknown[] }).__shared = []; navigator.share = async (d) => { (window as unknown as { __shared: unknown[] }).__shared.push(d); }; });
  await setup(page, "desk");
  const url = page.url();
  const button = page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" });
  await button.click();
  await expect(page.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
  // The visible label says it too (1.8n), then goes back.
  await expectVisible(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" }));
  await expect(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" })).toHaveText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\/seedinvite01$/);
  expect(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length)).toBe(0);
  expect(page.url()).toBe(url);
  await expect(button).toHaveText("Invite friends", { timeout: 4000 });

  // Double click: still on the page, no stuck state.
  await button.dblclick();
  expect(page.url()).toBe(url);
  await expect(page.getByLabel("Invite link")).toHaveCount(0);
});

test("desktop: a refused clipboard shows the link to copy by hand", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
  });
  await setup(page, "deny");
  await page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click();
  await expect(page.getByTestId("sidebar").getByLabel("Invite link")).toHaveValue(/\/join\/seedinvite01$/);
  await expect(page.getByRole("status").filter({ hasText: "Couldn’t copy" }).first()).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  async function openMenu(page: Page) {
    await page.getByRole("button", { name: "All events" }).click();
    return page.getByRole("dialog");
  }

  test("share sheet gets the link; menu stays open and the page does not change", async ({ page }) => {
    await page.addInitScript(() => { (window as unknown as { __shared: unknown[] }).__shared = []; navigator.share = async (d) => { (window as unknown as { __shared: unknown[] }).__shared.push(d); }; });
    await setup(page, "share");
    const url = page.url();
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: { url: string }[] }).__shared.map((d) => d.url))).toEqual([expect.stringMatching(/\/join\/seedinvite01$/)]);
    await expect(menu).toBeVisible();
    expect(page.url()).toBe(url);
    // The sheet is the feedback: the label never says "Link copied".
    await expect(menu.getByRole("button", { name: "Invite friends" })).toHaveText("Invite friends");
    await page.waitForTimeout(300);
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveCount(0);
  });

  test("a share error falls back to copy", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => { navigator.share = async () => { throw new DOMException("no", "NotAllowedError"); }; });
    await setup(page, "fail");
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect(menu.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
    await expectVisible(menu.getByRole("button", { name: "Link copied" }));
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveText("Link copied");
    await expect(menu.getByRole("button", { name: "Invite friends" })).toHaveText("Invite friends", { timeout: 4000 });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\/seedinvite01$/);
  });

  test("cancelling the share sheet (AbortError) does nothing", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      (window as unknown as { __calls: number }).__calls = 0;
      navigator.share = async () => { (window as unknown as { __calls: number }).__calls++; throw new DOMException("cancel", "AbortError"); };
    });
    await setup(page, "abort");
    await page.evaluate(() => navigator.clipboard.writeText("untouched"));
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __calls: number }).__calls)).toBe(1);
    await expect(menu.getByRole("status").filter({ hasText: "Invite link copied" })).toHaveCount(0);
    await expect(menu.getByLabel("Invite link")).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("untouched");
  });

  test("no navigator.share: copies instead", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
    await setup(page, "noshare");
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect(menu.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveText("Link copied");
    await expect(menu.getByRole("button", { name: "Invite friends" })).toHaveText("Invite friends", { timeout: 4000 });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\/seedinvite01$/);
  });
});
