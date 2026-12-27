// The phone's bottom bar stays put when a name is tapped (owner, 27 Dec). Since 1.6lb it is one row: a square "+" for
// Upload and the wide Save to phone button, the same boxes on Everyone and on one person.
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);
test.use({ viewport: { width: 390, height: 844 } });

test("the phone's Upload and Save buttons stay put when a name is tapped", async ({ page }) => {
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
  const boxes = async (save: RegExp) => {
    const up = (await bar.getByRole("button", { name: "Upload photos" }).boundingBox())!;
    const down = (await bar.getByRole("button", { name: save }).boundingBox())!;
    return { up, down };
  };
  await page.goto(`/events/${eventId}`);
  const all = await boxes(/^Save 2 photos to your phone$/);
  await page.getByRole("group", { name: "Photos by" }).getByRole("link", { name: /^Mo/ }).click();
  await expect(page).toHaveURL(/by=/);
  const mine = await boxes(/^Save Mo’s 2 photos$/);
  for (const b of [all, mine]) {
    expect(Math.abs(b.down.y - b.up.y)).toBeLessThan(2); // one row
    expect(Math.round(b.up.width)).toBe(Math.round(b.up.height)); // a square "+"
    expect(b.down.x).toBeGreaterThan(b.up.x + b.up.width); // Save beside it
  }
  expect(mine.up).toEqual(all.up);
  expect(mine.down).toEqual(all.down);
});
