// 1.8qa: a "Photos by" tap switches at once, in the browser: the address changes, but no page request goes to the
// server. The grid, the download button and the squares follow; Back and Forward work; a reload still shows the filter.
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("a Photos by tap filters without a server round trip, and Back undoes it", async ({ page }) => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const g = await makeGroup(db, `Instant ${Date.now()}`, [["Instant night", "2026-12-22", []]]);
  const eventId = g.eventIds[0];
  const person = async (name: string, n: number) => {
    const { data } = await db.auth.admin.createUser({ email: `e2e-if-${Math.random().toString(36).slice(2)}@example.com`, email_confirm: true });
    const id = data.user!.id;
    await db.from("profiles").update({ display_name: name }).eq("id", id);
    await db.from("group_members").insert({ group_id: g.id, user_id: id, role: "member" });
    await db.from("photos").insert(Array.from({ length: n }, (_, i) => ({ event_id: eventId, uploader_id: id, storage_key: `x/${eventId}/${id}/${i}`,
      sha256: `${eventId}-${id}-${i}`, status: "ready", thumb_key: `x/${eventId}/${id}/${i}-thumb` })));
    return id;
  };
  const mo = await person("Mo", 2);
  await person("Jo", 3);
  await signIn(page, `e2e-if-me-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Viewer");
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  await page.goto(`/events/${eventId}`);

  const row = page.getByRole("group", { name: "Photos by" });
  const frames = page.getByRole("region", { name: "Photos" }).getByRole("listitem");
  const bar = page.getByTestId("event-actions");
  await expect(frames).toHaveCount(5);
  await expect(bar.getByRole("button", { name: "Download all 5 photos" })).toBeVisible();

  // Any request for this event page from here on (a page load or a router fetch) would be a server round trip.
  const trips: string[] = [];
  page.on("request", (r) => { if (r.url().includes(`/events/${eventId}`) && r.resourceType() !== "image") trips.push(r.url()); });

  await row.getByRole("link", { name: /^Mo, 2 photos/ }).click();
  await expect(page).toHaveURL(new RegExp(`/events/${eventId}\\?by=${mo}$`));
  await expect(frames).toHaveCount(2);
  await expect(row.getByRole("link", { name: /^Mo/ })).toHaveAttribute("aria-current", "true");
  await expect(bar.getByRole("button", { name: "Download Mo’s 2 photos" })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/events/${eventId}$`));
  await expect(frames).toHaveCount(5);
  await expect(row.getByRole("link", { name: /^Everyone/ })).toHaveAttribute("aria-current", "true");
  await page.goForward();
  await expect(frames).toHaveCount(2);
  await row.getByRole("link", { name: /^Everyone/ }).click();
  await expect(frames).toHaveCount(5);
  expect(trips).toEqual([]);

  // A reload with the filter in the address renders it on the server.
  await row.getByRole("link", { name: /^Jo, 3 photos/ }).click();
  await page.reload();
  await expect(frames).toHaveCount(3);
  await expect(bar.getByRole("button", { name: "Download Jo’s 3 photos" })).toBeVisible();
});
