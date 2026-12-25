import { expect, test } from "@playwright/test";
import { signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("new user signs in with an emailed code, picks a name, and keeps the same profile next time", async ({ browser }) => {
  const email = `e2e-${Date.now()}@example.com`;

  const first = await browser.newContext();
  const page = await first.newPage();
  await signIn(page, email);
  await page.getByLabel("What should friends call you?").fill("Robin");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Signed in as Robin", { exact: true })).toBeVisible();
  await first.close();

  // Fresh browser, same email: no name prompt, same profile. The off-site `next` ("/\\evil.com") is ignored.
  const second = await browser.newContext();
  const page2 = await second.newPage();
  await signIn(page2, email, "/signin?next=/%5Cevil.com");
  await expect(page2.getByText("Signed in as Robin", { exact: true })).toBeVisible();
  expect(new URL(page2.url()).host).toBe("localhost:3000");
  await second.close();
});

test("invite link: sign in with a code, join, land on the group page; joining again is harmless", async ({ page }) => {
  const email = `e2e-join-${Date.now()}@example.com`;
  await page.goto("/join/seedinvite01");
  await expect(page.getByRole("heading", { name: "Join The Regulars" })).toBeVisible();
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await expect(page).toHaveURL(/\/signin\?next=/);

  await signIn(page, email, page.url());
  await page.getByLabel("What should friends call you?").fill("Jo");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/join\/seedinvite01$/);
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/);
  await expect(page.getByRole("heading", { name: "The Regulars" })).toBeVisible();
  const members = page.getByRole("region", { name: "Members" });
  await expect(members).toContainText("Jo (you)");
  await expect(members).toContainText("Alex (owner)");

  // Following the invite again goes straight to the group.
  await page.goto("/join/seedinvite01");
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/);
});

test("an unknown invite code shows an error", async ({ page }) => {
  await page.goto("/join/not-a-real-code");
  await expect(page.getByText("This invite link doesn't work")).toBeVisible();
});

test("a non-member can't open a group page", async ({ page }) => {
  await signIn(page, `e2e-outsider-${Date.now()}@example.com`);
  await page.getByLabel("What should friends call you?").fill("Outsider");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Signed in as Outsider", { exact: true })).toBeVisible();
  await page.goto("/groups/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  await expect(page.getByRole("heading", { name: "The Regulars" })).toHaveCount(0);
  await expect(page.getByText("404")).toBeVisible();
});
