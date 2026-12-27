// Owner pick A (27 Dec): on a phone, Upload has the first row of the bottom bar and the download button the next,
// whatever is selected. Before, "Download your 1 photo" fit beside Upload and the buttons jumped on a filter tap.
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
test.use({ viewport: { width: 390, height: 844 } });

test("the phone's Upload and download buttons stay put when a name is tapped", async ({ page }) => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const g = await makeGroup(db, `Bar ${Date.now()}`, [["Bar night", "2026-12-22", []]]);
  const eventId = g.eventIds[0];
  const { data: u } = await db.auth.admin.createUser({ email: `e2e-bar-${Math.random().toString(36).slice(2)}@example.com`, email_confirm: true });
  const mo = u.user!.id;
  await db.from("profiles").update({ display_name: "Mo" }).eq("id", mo);
  await db.from("group_members").insert({ group_id: g.id, user_id: mo, role: "member" });
  await db.from("photos").insert([0, 1].map((i) => ({ event_id: eventId, uploader_id: mo, storage_key: `x/${eventId}/${i}`, sha256: `${eventId}-${i}`, status: "ready", thumb_key: `x/${eventId}/${i}-thumb` })));
  await signIn(page, `e2e-bar-me-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Viewer");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);

  const bar = page.getByTestId("event-actions");
  const boxes = async (download: RegExp) => {
    const up = (await bar.getByRole("button", { name: "Upload photos" }).boundingBox())!;
    const down = (await bar.getByRole("button", { name: download }).boundingBox())!;
    return { up, down };
  };
  await page.goto(`/events/${eventId}`);
  const all = await boxes(/^Download all 2 photos$/);
  await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: /^Mo/ }).click();
  await expect(page).toHaveURL(/by=/);
  const mine = await boxes(/^Download Mo’s 2 photos$/); // short enough to have fit beside Upload before
  for (const b of [all, mine]) {
    expect(b.down.y).toBeGreaterThan(b.up.y + b.up.height - 1); // download on its own row, below Upload
    expect(Math.round(b.up.width)).toBe(Math.round(b.down.width)); // both full width
  }
  expect(mine.up).toEqual(all.up);
  expect(mine.down).toEqual(all.down);
  await expect(bar.getByRole("button", { name: /^Download Mo’s/ }).locator("svg")).toHaveCount(1); // the icon shows on a phone now
});
