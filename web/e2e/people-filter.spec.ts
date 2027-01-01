// 1.8o design picks 3A and 4A: the "Photos by" row is the one person filter, and one download button follows what is shown.
// Photos are bare rows (ready, with a thumbnail key), by the seeded users Alex and Sam.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const ALEX = "11111111-1111-1111-1111-111111111111";
const SAM = "22222222-2222-2222-2222-222222222222";
const SIZES = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// A group with Alex (3 photos) and Sam (2) in one event, and a new member `name` who has no photos.
async function setup(page: Page, name: string, counts: { alex: number; sam: number } = { alex: 3, sam: 2 }) {
  const db = admin();
  const g = await makeGroup(db, `Filter ${Date.now()}`);
  await db.from("group_members").upsert([{ group_id: g.id, user_id: ALEX, role: "owner" }, { group_id: g.id, user_id: SAM, role: "member" }],
    { onConflict: "group_id,user_id", ignoreDuplicates: true });
  const { data: ev } = await db.from("events").insert({ group_id: g.id, title: "Filter night", date: "2026-12-20", created_by: ALEX }).select("id").single();
  const eventId = ev!.id as string;
  const rows = [
    ...Array.from({ length: counts.alex }, (_, i) => ({ uploader: ALEX, tag: `a${i}` })),
    ...Array.from({ length: counts.sam }, (_, i) => ({ uploader: SAM, tag: `s${i}` })),
  ].map((r) => ({
    event_id: eventId, uploader_id: r.uploader, storage_key: `x/${eventId}/${r.tag}`, sha256: `${eventId}-${r.tag}`,
    status: "ready", thumb_key: `x/${eventId}/${r.tag}-thumb`, original_filename: `${r.tag}.jpg`,
  }));
  for (let i = 0; i < rows.length; i += 200) expect((await db.from("photos").insert(rows.slice(i, i + 200))).error).toBeNull();
  const email = `e2e-pf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, name);
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  await page.goto(`/events/${eventId}`);
  // By email, not display name: earlier runs leave other users with the same (odd) name.
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  return { db, eventId, groupId: g.id as string, meId: link!.user!.id as string };
}
async function cleanup(db: SupabaseClient, eventId: string, groupId: string) {
  await db.from("jobs").delete().eq("payload->>event_id", eventId);
  await db.from("events").delete().eq("id", eventId);
  await db.from("groups").delete().eq("id", groupId);
}

for (const size of SIZES) {
  // 390 px is a phone (by device, ADR-0024): a narrow computer window has the sticky bar as a row between the two.
  test.describe(`at ${size.width}px`, () => {
    if (size.width === 390) test.use({ userAgent: IPHONE.userAgent, hasTouch: true });
  test(`Photos by: one row of squares is the filter, at ${size.width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    const name = `Kit${Math.random().toString(36).slice(2, 6)}`;
    const { db, eventId, groupId } = await setup(page, name);
    try {
      const row = page.getByRole("group", { name: "Photos by" });
      await expect(row).toBeVisible();
      // The old second row and the old text nav are gone.
      await expect(page.getByRole("heading", { name: "Who was there" })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Who was there" })).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Whose photos" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Mine", exact: true })).toHaveCount(0);

      const everyone = row.getByRole("link", { name: "Everyone, 5 photos" });
      const alex = row.getByRole("link", { name: "Alex, 3 photos" });
      const sam = row.getByRole("link", { name: "Sam, 2 photos" });
      await expect(everyone).toHaveAttribute("aria-current", "true");
      await expect(alex).not.toHaveAttribute("aria-current", "true");
      await expect(alex).toHaveAttribute("title", "Alex");
      await expect(alex).toContainText("Al");
      await expect(alex).toContainText("3");
      await expect(sam).toContainText("2");
      expect((await alex.boundingBox())!.height).toBe(44);
      expect((await alex.boundingBox())!.width).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole("img")).toHaveCount(5);

      // The signed-in user marks "I was there too": a dashed square with 0, right in the same row, that does nothing.
      await row.getByRole("button", { name: "+ I was there too" }).click();
      const none = row.getByRole("button", { name: `${name} was there, no photos` });
      await expect(none).toBeVisible();
      await expect(none).toHaveAttribute("aria-disabled", "true");
      await expect(none).toContainText("0");
      await expect(none).toHaveCSS("border-top-style", "dashed");
      await expect(row.getByRole("button", { name: "I wasn't there" })).toBeVisible();
      const url = page.url();
      await none.click({ force: true });
      expect(page.url()).toBe(url);
      await expect(page.getByRole("img")).toHaveCount(5);

      // Alex: in the address, filled in, the others not; survives a reload.
      await alex.click();
      await expect(page).toHaveURL(new RegExp(`\\?by=${ALEX}$`));
      await expect(alex).toHaveAttribute("aria-current", "true");
      await expect(everyone).not.toHaveAttribute("aria-current", "true");
      await expect(page.getByRole("img")).toHaveCount(3);
      await expect(page.getByRole("img", { name: /by Alex/ })).toHaveCount(3);
      await expect(alex).toHaveCSS("background-color", "rgb(18, 17, 16)");
      await page.reload();
      await expect(alex).toHaveAttribute("aria-current", "true");
      await expect(page.getByRole("img")).toHaveCount(3);
      // Back to Everyone, and the browser Back button returns to Alex.
      await everyone.click();
      await expect(page.getByRole("img")).toHaveCount(5);
      await page.goBack();
      await expect(alex).toHaveAttribute("aria-current", "true");

      // The empty gap between the filter and the Select row is gone: one flex gap (24 px), not two or three.
      const rowBox = (await row.boundingBox())!;
      const select = (await page.getByRole("button", { name: "Select", exact: true }).boundingBox())!;
      expect(select.y - (rowBox.y + rowBox.height)).toBeLessThan(60);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    } finally {
      await cleanup(db, eventId, groupId);
    }
  });
  });
}

test("Photos by: a name with non-Latin letters, emoji and quotes makes a readable dashed square", async ({ page }) => {
  test.setTimeout(120_000);
  const name = "李雷 🎉 \"Lei\"";
  const { db, eventId, groupId } = await setup(page, name);
  try {
    const row = page.getByRole("group", { name: "Photos by" });
    await row.getByRole("button", { name: "+ I was there too" }).click();
    const none = row.getByRole("button", { name: `${name} was there, no photos` });
    await expect(none).toBeVisible();
    await expect(none).toContainText("李雷");
    await expect(none).toHaveAttribute("title", `${name} was there, no photos`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  } finally {
    await cleanup(db, eventId, groupId);
  }
});

test("one download button: Everyone, one person and Select follow what is shown (zip states are in zip.spec)", async ({ page }) => {
  test.setTimeout(180_000);
  await admin().storage.createBucket(process.env.S3_BUCKET!);
  const name = `Kit${Math.random().toString(36).slice(2, 6)}`;
  const { db, eventId, groupId } = await setup(page, name);
  const actions = page.getByTestId("event-actions");
  try {
    // Everyone: one button for the whole event; no separate "Download these" and no grey note box.
    await expect(actions.getByRole("button", { name: "Download 5 photos" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Download these/ })).toHaveCount(0);
    await expect(page.getByText(/Download these/)).toHaveCount(0);

    // A person: the same button, worded for them.
    await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: "Alex, 3 photos" }).click();
    await expect(actions.getByRole("button", { name: "Download Alex’s 3 photos" })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Download 5 photos" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Download these/ })).toHaveCount(0);
    await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: "Sam, 2 photos" }).click();
    await expect(actions.getByRole("button", { name: "Download Sam’s 2 photos" })).toBeVisible();

    // Select mode: the one button follows the ticks (one photo is a plain link); there is no Select bar.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: /by Sam/ }).first().click();
    await expect(actions.getByRole("link", { name: "Download photo" })).toHaveAttribute("href", /^\/api\/photos\/[0-9a-f-]{36}\/download$/);
    await expect(page.getByTestId("selection-bar")).toHaveCount(0); // no bottom bar on a computer
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
  } finally {
    await cleanup(db, eventId, groupId);
  }
});

test("one download button: over 500 photos for a person says to use Select on a computer; a phone saves them in batches", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const name = `Kit${Math.random().toString(36).slice(2, 6)}`;
  const { db, eventId, groupId } = await setup(page, name, { alex: 1, sam: 501 });
  try {
    await page.goto(`/events/${eventId}?by=${SAM}`);
    const big = page.getByTestId("event-actions").getByRole("button", { name: "Download Sam’s 501 photos" });
    await expect(big).toBeDisabled();
    await expect(page.getByText("Too many to zip at once (500 max). Use Select.")).toBeVisible();
    // A phone has no zip and no cap (1.6lb): the album holds up at 390 px, without sideways scroll. The same signed-in
    // user on an iPhone (1.8w: the device decides, so a phone test needs a phone's identity).
    const phone = await (await browser.newContext({ ...IPHONE, storageState: await page.context().storageState() })).newPage();
    await phone.goto(`/events/${eventId}?by=${SAM}`);
    const save = phone.getByTestId("event-actions").getByRole("button", { name: "Save Sam’s 501 photos" });
    await expect(save).toBeVisible();
    expect((await save.boundingBox())!.width).toBeLessThanOrEqual(362);
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await phone.context().close();
  } finally {
    await cleanup(db, eventId, groupId);
  }
});

test("signed out: the filter links and download are not offered, and the page sends you to sign in", async ({ page }) => {
  const { db, eventId, groupId } = await setup(page, `Kit${Math.random().toString(36).slice(2, 6)}`);
  try {
    await page.context().clearCookies();
    await page.goto(`/events/${eventId}?by=${SAM}`);
    await expect(page).toHaveURL(/\/signin/);
    await expect(page.getByRole("group", { name: "Photos by" })).toHaveCount(0);
  } finally {
    await cleanup(db, eventId, groupId);
  }
});
