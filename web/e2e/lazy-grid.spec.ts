// 1.8p: the grid's first row loads at once with high priority; everything after it loads lazily.
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("first row eager and high priority, the rest lazy (Select mode too)", async ({ page }) => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `e2e-lazy-${Date.now()}@example.com`;
  await signIn(page, email);
  await finishProfile(page, "Lou");
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const g = await makeGroup(db, `Lazy ${Date.now()}`, [["Lazy night", "2026-12-20", Array(12).fill("ready")]]);
  await db.from("group_members").insert({ group_id: g.id, user_id: link!.user!.id, role: "member" });
  // A thumb key makes each row render as an image (the link is signed; the object needn't exist for this check).
  const { data: rows } = await db.from("photos").select("id").eq("event_id", g.eventIds[0]);
  for (const r of rows!) await db.from("photos").update({ thumb_key: `events/${g.eventIds[0]}/thumbs/${r.id}.webp` }).eq("id", r.id);
  try {
    await page.goto(`/events/${g.eventIds[0]}`);
    const imgs = page.getByRole("region", { name: "Photos" }).locator("img");
    await expect(imgs).toHaveCount(12);
    const attrs = async () => imgs.evaluateAll((els) => els.map((e) => [e.getAttribute("loading"), e.getAttribute("fetchpriority")]));
    const expected = [...Array(5).fill(["eager", "high"]), ...Array(7).fill(["lazy", "auto"])];
    expect(await attrs()).toEqual(expected);
    await page.getByRole("button", { name: "Select" }).click();
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible(); // Select mode is on
    expect(await attrs()).toEqual(expected);
  } finally {
    await db.from("groups").delete().eq("id", g.id);
  }
});
