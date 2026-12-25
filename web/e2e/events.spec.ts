import { expect, test } from "@playwright/test";
import { signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("create an event, mark attendance, unmark, and see the event on the group page", async ({ page }) => {
  await signIn(page, `e2e-events-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await page.getByLabel("What should friends call you?").fill("Sam");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await expect(page.getByRole("heading", { name: "The Regulars" })).toBeVisible();

  const title = `Pub night ${Date.now()}`;
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Date").fill("2026-12-20");
  await page.getByRole("button", { name: "Create event" }).click();

  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const attendees = page.getByRole("region", { name: "Who was there" });
  await expect(attendees).toHaveCount(0); // nobody yet: no region

  await expect(page.getByRole("button", { name: "+ I was there too" })).toBeVisible();
  await page.getByRole("button", { name: "+ I was there too" }).click();
  await expect(page.getByRole("button", { name: "I wasn't there" })).toBeVisible();
  await expect(attendees).toContainText("Sam");

  await page.getByRole("button", { name: "I wasn't there" }).click();
  await expect(page.getByRole("button", { name: "+ I was there too" })).toBeVisible();
  await expect(attendees).toHaveCount(0);

  await page.getByRole("link", { name: "New event" }).click() // the shell has no group link; this lands on the group page;
  await expect(page.locator("main").getByRole("link", { name: title })).toBeVisible();
});

test("an invalid event title shows an error instead of creating the event", async ({ page }) => {
  await signIn(page, `e2e-events-bad-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await page.getByLabel("What should friends call you?").fill("Kit");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await page.getByLabel("Title").fill("   ");
  await page.getByLabel("Date").fill("2026-12-20");
  // The input is `required`, but whitespace passes the browser check and must fail on the server.
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByText("Give the event a title")).toBeVisible();
});

test("an impossible event date shows an error instead of throwing", async ({ page }) => {
  await signIn(page, `e2e-events-date-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await page.getByLabel("What should friends call you?").fill("Kit");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  // The browser's date picker blocks bad values, so turn the input into a text box first.
  await page.getByLabel("Title").fill("Bad date night");
  await page.getByLabel("Date").evaluate((el: HTMLInputElement) => { el.type = "text"; el.value = "2026-13-45"; });
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByText("Pick a valid date.")).toBeVisible();
  await expect(page).toHaveURL(/error=date/);
});
