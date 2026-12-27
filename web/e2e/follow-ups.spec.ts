// 1.8m follow-ups: ?by= survives sign-in, a long name never scrolls the page sideways, and a person whose photos
// are all duplicates gets a line instead of a blank album.
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const LONG = "W".repeat(40); // 40 wide letters, no spaces

// A group with one event, a member (the viewer) and two other uploaders: one with a long name and a ready photo,
// one whose only photo is a duplicate.
async function setup(page: import("@playwright/test").Page) {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const g = await makeGroup(db, `Follow ${Date.now()}`, [["Follow night", "2026-12-22", []]]);
  const eventId = g.eventIds[0];
  const person = async (name: string, status: string) => {
    const { data, error } = await db.auth.admin.createUser({ email: `e2e-fu-${Math.random().toString(36).slice(2)}@example.com`, email_confirm: true });
    if (error) throw new Error(error.message);
    const id = data.user.id;
    await db.from("profiles").update({ display_name: name }).eq("id", id);
    await db.from("group_members").insert({ group_id: g.id, user_id: id, role: "member" });
    // A thumb key, so a ready row shows as a photo (a ready row without one shows as failed, 1.8o).
    await db.from("photos").insert({ event_id: eventId, uploader_id: id, storage_key: `x/${eventId}/${id}`, sha256: `${eventId}-${id}`, status, thumb_key: `x/${eventId}/${id}-thumb` });
    return id;
  };
  const longId = await person(LONG, "ready");
  const dupeId = await person("Dana", "duplicate");
  const email = `e2e-fu-me-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Viewer");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  return { eventId, longId, dupeId, email };
}

test("a signed-out reload of an event with ?by= keeps the filter through sign-in", async ({ page }) => {
  const { eventId, longId, email } = await setup(page);
  await page.context().clearCookies();
  await page.goto(`/events/${eventId}?by=${longId}`);
  await expect(page).toHaveURL(/\/signin\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(`/events/${eventId}?by=${longId}`);
  await signIn(page, email, `/signin?next=${encodeURIComponent(`/events/${eventId}?by=${longId}`)}`);
  await expect(page).toHaveURL(new RegExp(`/events/${eventId}\\?by=${longId}$`));
  await expect(page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: new RegExp(`^${LONG}`) })).toHaveAttribute("aria-current", "true");
});

test("a long name with no spaces never scrolls the page sideways at 390 px", async ({ browser }) => {
  // An iPhone, not a desktop Chrome at phone width (1.8w: saving follows the device).
  const page = await (await browser.newContext(IPHONE)).newPage();
  const { eventId, longId } = await setup(page);
  for (const path of [`/events/${eventId}`, `/events/${eventId}?by=${longId}`]) {
    await page.goto(path);
    await expect(page.getByRole("group", { name: "Photos by" })).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, path).toBeLessThanOrEqual(0);
    // The page may hide sideways overflow, so also check the row and the download button stay inside the window.
    const row = (await page.getByRole("group", { name: "Photos by" }).boundingBox())!;
    expect(row.x + row.width, path).toBeLessThanOrEqual(390);
    if (path.includes("by=")) {
      const button = page.getByRole("button", { name: new RegExp(`^Save ${LONG}’s 1 photo$`) });
      await expect(button).toBeVisible();
      const box = (await button.boundingBox())!;
      expect(box.x + box.width, path).toBeLessThanOrEqual(390);
    }
  }
});

test("someone whose photos are all duplicates gets a line, not a blank album", async ({ page }) => {
  const { eventId, dupeId } = await setup(page);
  await page.goto(`/events/${eventId}?by=${dupeId}`);
  await expect(page.getByText("All of Dana’s photos here are duplicates of others.")).toBeVisible();
  await expect(page.getByText("Nobody’s developed this one")).toHaveCount(0);
  // Everyone still shows the other photo, and the line is gone.
  await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: /^Everyone/ }).click();
  await expect(page.getByText(/duplicates of others/)).toHaveCount(0);
});
