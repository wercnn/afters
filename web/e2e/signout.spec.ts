// Sign out (1.8o): "Signed in as <name> · Sign out" at the bottom of the sidebar and the phone menu.
import { expect, test, type Page } from "@playwright/test";
import { finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function setup(page: Page, tag: string) {
  await signIn(page, `e2e-signout-${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Nina");
  await joinRegulars(page);
}

async function eventUrl(page: Page) {
  // Any event of the seeded group; the group page redirects or lists them.
  await page.getByRole("navigation", { name: "Events" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url();
}

async function expectSignedOut(page: Page, event: string) {
  // Landing on the sign-in page is the confirmation (owner, 2026-12-26: no "signed out" message).
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole("heading", { name: /email/i })).toBeVisible();
  // The session is really gone: a private page sends you to sign in again ...
  await page.goto(event);
  await expect(page).toHaveURL(/\/signin\?next=/);
  // ... and neither Back nor a reload brings any group content back.
  await page.goBack();
  await expect(page).toHaveURL(/\/signin/);
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(/\/signin/);
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  await expect(page.getByText("Signed in as")).toHaveCount(0);
}

// Count the server-action requests (POSTs to the page), so a double click can be shown to send one.
function countPosts(page: Page) {
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) posts.push(r.url()); });
  return posts;
}

test("desktop: the sidebar says who you are and Sign out ends the session (double click sends one request)", async ({ page }) => {
  await setup(page, "desk");
  const event = await eventUrl(page);
  const side = page.getByTestId("sidebar");
  await expect(side.getByText("Signed in as Nina").first()).toBeVisible();
  const posts = countPosts(page);
  await side.getByRole("button", { name: "Sign out" }).dblclick();
  await expectSignedOut(page, event);
  expect(posts).toHaveLength(1);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the menu has Sign out too", async ({ page }) => {
    await setup(page, "phone");
    await page.getByRole("button", { name: "All events" }).click();
    const menu = page.getByRole("dialog");
    await expect(menu.getByText("Signed in as Nina")).toBeVisible();
    const event = page.url();
    const posts = countPosts(page);
    // Two submits before the menu has closed (a double tap): only the first starts the close-then-sign-out.
    await menu.getByRole("button", { name: "Sign out" }).locator("xpath=ancestor::form")
      .evaluate((f: HTMLFormElement) => { f.requestSubmit(); f.requestSubmit(); });
    await expectSignedOut(page, event);
    expect(posts).toHaveLength(1);
  });
});

test("a name with emoji, quotes and non-Latin letters is shown as typed", async ({ page }) => {
  await signIn(page, `e2e-signout-odd-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, `Zoë "Ž" 山田 🎉`);
  await joinRegulars(page);
  await expect(page.getByTestId("sidebar").getByText(`Signed in as Zoë "Ž" 山田 🎉`)).toBeVisible();
});

test("?error=signout shows the failure message once", async ({ page }) => {
  await page.goto("/signin?error=signout");
  await expect(page.getByText("Couldn’t sign you out. Please try again.")).toBeVisible();
  await expect(page).toHaveURL(/\/signin$/);
  await page.reload();
  await expect(page.getByText("Couldn’t sign you out.")).toHaveCount(0);
});
