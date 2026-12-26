import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("double-clicking Join makes exactly one membership and lands on the group page", async ({ page }) => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `e2e-join-dbl-${Date.now()}@example.com`;
  // Own empty group: the seeded one may hold other specs' photos, which would change where Join lands (1.8i).
  const g = await makeGroup(admin, `E2E dbl ${Date.now()}`);
  await signIn(page, email, `/signin?next=/join/${g.code}`);
  await finishProfile(page, "Joy");
  // Slow the server action down so the pending state can be seen: the button must be disabled meanwhile.
  await page.route(/\/join\//, async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  const join = page.getByRole("button", { name: /^Join E2E dbl/ });
  await join.click();
  await expect(join).toBeDisabled();
  await join.dblclick({ force: true, noWaitAfter: true }).catch(() => {});
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Page not found")).toHaveCount(0);
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const me = users.users.find((u) => u.email === email)!;
  const { data } = await admin.from("group_members").select("group_id").eq("user_id", me.id);
  expect(data).toHaveLength(1);
  await admin.from("groups").delete().eq("id", g.id);
});

async function userId(email: string) {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  return { admin, id: users.users.find((u) => u.email === email)!.id };
}

test("a signed-in user who never picked a name is sent to the name step, on load and on Join, then joins", async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e-join-nameless-${stamp}@example.com`;
  // Own empty group, so Join lands on its group page whatever other specs have uploaded (1.8i).
  const g = await makeGroup(createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!), `E2E nameless ${stamp}`);
  // Sign in, then leave before naming.
  await signIn(page, email);
  await expect(page.getByLabel("Your name")).toBeVisible();
  await page.goto(`/join/${g.code}`);
  await expect(page).toHaveURL(new RegExp(`/signin\\?next=%2Fjoin%2F${g.code}$`));
  await finishProfile(page, "Nia");
  await expect(page).toHaveURL(new RegExp(`/join/${g.code}$`));

  // Named now; open the page, then lose the name (as if another tab cleared it) and click Join.
  const { admin, id } = await userId(email);
  const join = page.getByRole("button", { name: `Join E2E nameless ${stamp}` });
  await expect(join).toBeVisible();
  await admin.from("profiles").update({ display_name: null }).eq("id", id);
  await join.click();
  await expect(page.getByLabel("Your name")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/signin\\?next=%2Fjoin%2F${g.code}$`));
  const { data: before } = await admin.from("group_members").select("group_id").eq("user_id", id);
  expect(before).toHaveLength(0);

  await finishProfile(page, "Nia");
  await page.getByRole("button", { name: `Join E2E nameless ${stamp}` }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${g.id}$`));
  await admin.from("groups").delete().eq("id", g.id);
});

// The join action's own failure can't be forced from outside: its upsert only fails if the profile row
// vanishes between the name check and the insert, which no test hook can hit without a test-only switch in
// production code. So this opens the URL the action redirects to on failure and checks what the user sees.
test("?error=join shows a clear message and the Join button stays usable", async ({ page }) => {
  await signIn(page, `e2e-join-err-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01%3Ferror=join");
  await finishProfile(page, "Eli");
  await expect(page.getByText("Couldn’t join just now. Please try again.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Join The Regulars" })).toBeEnabled();
  // The banner clears itself from the URL (path kept), so a reload doesn't show it again (1.8h).
  await expect(page).toHaveURL(/\/join\/seedinvite01$/);
  await page.reload();
  await expect(page.getByRole("button", { name: "Join The Regulars" })).toBeEnabled();
  await expect(page.getByText("Couldn’t join just now. Please try again.")).toHaveCount(0);
});

// 1.8i: after Join, the newest event with photos opens, else the group page.
test("after Join, the newest event with photos opens, otherwise the group page", async ({ page }) => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const stamp = Date.now();
  const withPhotos = await makeGroup(admin, `E2E join photos ${stamp}`, [
    ["Older", "2027-01-01", ["ready"]], ["Newest with photos", "2027-02-02", ["ready"]], ["Newer, empty", "2027-03-03", []],
  ]);
  const empty = await makeGroup(admin, `E2E join empty ${stamp}`, [["No photos", "2027-01-01", ["duplicate"]]]);
  try {
    await signIn(page, `e2e-join-land-${stamp}@example.com`, `/signin?next=/join/${withPhotos.code}`);
    await finishProfile(page, "Lia");
    await expect(page).toHaveURL(new RegExp(`/join/${withPhotos.code}$`));
    await page.getByRole("button", { name: `Join E2E join photos ${stamp}` }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${withPhotos.eventIds[1]}$`));

    await page.goto(`/join/${empty.code}`);
    await page.getByRole("button", { name: `Join E2E join empty ${stamp}` }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${empty.id}$`));
  } finally {
    await admin.from("groups").delete().in("id", [withPhotos.id, empty.id]);
  }
});
