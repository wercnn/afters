import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { IPHONE, SEED_GROUP_ID, finishProfile, joinRegulars, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

// Group settings (1.8yha): a gear beside the group name opens /groups/<id>/settings (name, members, invite link).
// The name edit form and the member and invite checks are in edit.spec.ts, signin.spec.ts and a11y.spec.ts.
test.beforeAll(waitForCodeTemplate);
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const SETTINGS = `/groups/${SEED_GROUP_ID}/settings`;
const noSideScroll = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("a member sees the gear, it leads to the page, looks current there, and there is no Edit", async ({ page }) => {
  await signIn(page, `e2e-gear-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Gia");
  await joinRegulars(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const gear = page.getByTestId("sidebar").getByRole("link", { name: "Group settings" });
  await expect(gear).toHaveAttribute("title", "Group settings");
  await expect(gear).not.toHaveAttribute("aria-current", "page");
  await gear.click();
  await expect(page).toHaveURL(new RegExp(`${SETTINGS}$`));
  await expect(page.getByRole("heading", { name: "Group settings", level: 1 })).toBeVisible();
  await expect(gear).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Edit group name" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: /members?/ })).toContainText("Gia, that’s you");
  await expect(page.getByRole("heading", { name: "Name" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invite" })).toBeVisible();
  // The group page no longer lists members or the invite link, but keeps New event and the sidebar footer.
  await page.goto(`/groups/${SEED_GROUP_ID}`);
  await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
  await expect(page.getByRole("region", { name: /members?/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy invite link" })).toHaveCount(0);
  await expect(page.getByTestId("sidebar").getByText(/\d+ members/)).toBeVisible();
});

test("the owner sees the gear and Edit group name on the page", async ({ page }) => {
  const db = admin();
  const email = `e2e-gear-owner-${Date.now()}@example.com`;
  await signIn(page, email);
  await finishProfile(page, "Ola");
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const g = await makeGroup(db, `Gear ${Date.now()}`);
  try {
    await db.from("group_members").insert({ group_id: g.id, user_id: link!.user!.id, role: "owner" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/groups/${g.id}`);
    await page.getByTestId("sidebar").getByRole("link", { name: "Group settings" }).click();
    await expect(page).toHaveURL(`/groups/${g.id}/settings`);
    await expect(page.getByRole("button", { name: "Edit group name" })).toBeVisible();
    await expect(page.getByRole("region", { name: /members?/ })).toContainText("Ola, that’s you");
    await expect(page.getByRole("region", { name: /members?/ })).toContainText("(owner)");
  } finally {
    await db.from("groups").delete().eq("id", g.id);
  }
});

test("signed out, the page goes to sign-in and back", async ({ page }) => {
  await page.goto(SETTINGS);
  await expect(page).toHaveURL(/\/signin\?next=/);
  expect(decodeURIComponent(new URL(page.url()).searchParams.get("next") ?? "")).toBe(SETTINGS);
  await signIn(page, `e2e-gear-back-${Date.now()}@example.com`, page.url());
  await finishProfile(page, "Bo");
  // Not a member of the seed group: the page is a 404, not an error or a redirect loop.
  await expect(page.getByRole("heading", { name: "This page isn’t here" })).toBeVisible();
});

test("a non-member gets a 404", async ({ page }) => {
  await signIn(page, `e2e-gear-out-${Date.now()}@example.com`);
  await finishProfile(page, "Out");
  await expect(page.getByText("Signed in as Out", { exact: true })).toBeVisible();
  await page.goto(SETTINGS); // streamed page: the status is 200, the content is the not-found page
  await expect(page.getByRole("heading", { name: "This page isn’t here" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Group settings" })).toHaveCount(0);
});

test.describe("phone", () => {
  test.use(IPHONE);
  test("the gear is in the menu; tapping it closes the menu and opens the page; no sideways scroll", async ({ page }) => {
    await signIn(page, `e2e-gear-ph-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
    await finishProfile(page, "Pia");
    await joinRegulars(page);
    await page.getByRole("button", { name: "All events" }).click();
    const menu = page.getByRole("dialog");
    await menu.getByRole("link", { name: "Group settings" }).tap();
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${SETTINGS}$`));
    await expect(page.getByRole("heading", { name: "Group settings", level: 1 })).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await page.getByRole("button", { name: "All events" }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Group settings" })).toHaveAttribute("aria-current", "page");
  });
});
