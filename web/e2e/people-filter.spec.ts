// 1.8o design picks 3A and 4A: the "Photos by" row is the one person filter, and one download button follows what is shown.
// Photos are bare rows (ready, with a thumbnail key), by the seeded users Alex and Sam; the zip jobs are put in the
// database by hand with a parked run_after, so the worker leaves them alone and each state can be checked.
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const ALEX = "11111111-1111-1111-1111-111111111111";
const SAM = "22222222-2222-2222-2222-222222222222";
const SIZES = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const hourOut = () => new Date(Date.now() + 3600_000).toISOString();
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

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
const s3 = () => new S3Client({
  endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
});

for (const size of SIZES) {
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

test("one download button: Everyone, one person, Select, and every zip state shows in the button", async ({ page }) => {
  test.setTimeout(180_000);
  await admin().storage.createBucket(process.env.S3_BUCKET!);
  const name = `Kit${Math.random().toString(36).slice(2, 6)}`;
  const { db, eventId, groupId, meId } = await setup(page, name);
  const actions = page.getByTestId("event-actions");
  try {
    // Everyone: one button for the whole event; no separate "Download these" and no grey note box.
    await expect(actions.getByRole("button", { name: "Download all 5 photos" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Download these/ })).toHaveCount(0);
    await expect(page.getByText(/Download these/)).toHaveCount(0);

    // A person: the same button, worded for them.
    await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: "Alex, 3 photos" }).click();
    await expect(actions.getByRole("button", { name: "Download Alex’s 3 photos" })).toBeVisible();
    await expect(actions.getByRole("button", { name: /Download all/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Download these/ })).toHaveCount(0);
    await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: "Sam, 2 photos" }).click();
    await expect(actions.getByRole("button", { name: "Download Sam’s 2 photos" })).toBeVisible();

    // Select mode: the selection bar's own button keeps "Download N photos".
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: /by Sam/ }).first().click();
    await expect(page.getByTestId("selection-bar").getByRole("button", { name: "Download 1 photo" })).toBeVisible();
    await page.getByTestId("selection-bar").getByRole("button", { name: "Cancel" }).click();

    // A selection zip in each state (jobs for this user and event), shown in the button area, never in a box.
    const { data: photos } = await db.from("photos").select("id").eq("event_id", eventId).eq("uploader_id", SAM);
    const photoIds = photos!.map((p) => p.id as string);
    const job = async (patch: Record<string, unknown>) => {
      const { data, error } = await db.from("jobs").insert({
        type: "build_selection_zip", payload: { event_id: eventId, photo_ids: photoIds, requested_by: meId }, run_after: hourOut(), ...patch,
      }).select("id, updated_at").single();
      expect(error).toBeNull();
      return data!;
    };
    const grey = page.getByRole("status").filter({ hasText: /are ready|Your 2 photos|Zipping your/ });

    const pending = await job({});
    await page.goto(`/events/${eventId}?by=${SAM}&selection=${pending.id}`);
    await expect(actions.getByRole("button", { name: "Zipping 2 photos…" })).toBeDisabled();
    await expect(actions.getByText("You can leave this page.")).toBeVisible();
    await expect(grey).toHaveCount(0);

    const failed = await job({ status: "failed", error: "test" });
    await page.goto(`/events/${eventId}?by=${SAM}&selection=${failed.id}`);
    await expect(actions.getByRole("alert")).toHaveText("Couldn’t zip those photos.");
    await actions.getByRole("link", { name: "Choose again" }).click(); // back to the person's own button
    await expect(page).toHaveURL(new RegExp(`\\?by=${SAM}$`));
    await expect(actions.getByRole("button", { name: "Download Sam’s 2 photos" })).toBeVisible();

    const expired = await job({ status: "done", created_at: new Date(Date.now() - 25 * 3600_000).toISOString() });
    await page.goto(`/events/${eventId}?by=${SAM}&selection=${expired.id}`);
    await expect(actions.getByText("That download has expired.")).toBeVisible();

    const empty = await job({ status: "done" }); // done, but no zip in storage
    await page.goto(`/events/${eventId}?by=${SAM}&selection=${empty.id}`);
    await expect(actions.getByText("Those photos aren’t available any more.")).toBeVisible();

    const ready = await job({ status: "done" });
    await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/selections/${ready.id}.zip`, Body: Buffer.from("zip") }));
    await page.goto(`/events/${eventId}?by=${SAM}&selection=${ready.id}`);
    await expect(actions.getByRole("link", { name: "Save 2 photos (zip)" })).toHaveAttribute("href", `/api/events/${eventId}/zip?job=${ready.id}`);
    await expect(actions.getByText(`Made ${clock(ready.updated_at as string)} · original photos`)).toBeVisible();
    await expect(grey).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Download these/ })).toHaveCount(0);

    // Everyone's event zip: ready shows "Save 5 photos (zip)" and when it was made.
    const { data: made } = await db.from("jobs").insert({ type: "build_zip", status: "done", payload: { event_id: eventId } }).select("id, updated_at").single();
    await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: `events/${eventId}/zips/${made!.id}.zip`, Body: Buffer.from("zip") }));
    await page.goto(`/events/${eventId}`);
    await expect(actions.getByRole("link", { name: "Save 5 photos (zip)" })).toBeVisible();
    await expect(actions.getByText(`Made ${clock(made!.updated_at as string)} · original photos`)).toBeVisible();
    // The event zip isn't shown while looking at one person (switch back and it is still there).
    await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: "Sam, 2 photos" }).click();
    await expect(actions.getByRole("link", { name: /^Save/ })).toHaveCount(0);
    await expect(actions.getByRole("button", { name: "Download Sam’s 2 photos" })).toBeVisible();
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
    const big = page.getByTestId("event-actions").getByRole("button", { name: "Too many to zip at once (500 max). Use Select." });
    await expect(big).toBeDisabled();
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
