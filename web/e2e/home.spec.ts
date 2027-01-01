import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// Only users on the allow-list may create groups (1.8f, ADR-0021); the owner's script does this in production.
async function allowGroupCreator(email: string) {
  const db = admin();
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.user) throw new Error(`no user for ${email}: ${error?.message}`);
  const { error: rpcError } = await db.rpc("allow_group_creator", { uid: data.user.id });
  if (rpcError) throw new Error(`allow_group_creator failed: ${rpcError.message}`);
}

test("signed out, / goes to the sign-in page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/signin$/);
});

test("a new user starts a group, and / then goes straight into it", async ({ page, browser }) => {
  const db = admin();
  const groupName = `E2E group 🍻 友達 ${Date.now()}`;
  try {
    const email = `e2e-home-${Date.now()}@example.com`;
    await signIn(page, email);
    await allowGroupCreator(email);
    await finishProfile(page, "Hollis");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Start a group" })).toBeVisible();
    await expect(page.getByText("Signed in as Hollis", { exact: true })).toBeVisible();

    if (process.env.UPDATE_SCREENSHOTS === "1") {
      // The phone shot is an iPhone (same session), not a desktop Chrome at phone width.
      const phone = await (await browser.newContext({ ...IPHONE, storageState: await page.context().storageState() })).newPage();
      await phone.goto("/");
      await phone.screenshot({ path: "../docs/screenshots/start-group-mobile-390.png", fullPage: true });
    }

    // Empty and whitespace-only names are refused.
    await page.getByLabel("Group name").fill("   ");
    await page.getByRole("button", { name: "Start the group" }).click();
    await expect(page.locator("main").getByRole("alert")).toHaveText("Give the group a name of 1 to 60 characters.");

    // 61 characters are refused; emoji and non-Latin names within the limit are accepted (the DB check backs this up).
    // Start from a clean page so the alert below comes from this submit, not the one before.
    await page.goto("/");
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    // The input's maxLength would cut a typed name to 60, so remove it to reach the server check.
    await page.getByLabel("Group name").evaluate((el) => el.removeAttribute("maxlength"));
    await page.getByLabel("Group name").fill("g".repeat(61));
    await page.getByRole("button", { name: "Start the group" }).click();
    await expect(page.locator("main").getByRole("alert")).toHaveText("Give the group a name of 1 to 60 characters.");
    // The banner clears itself from the URL (it stays on screen), so a reload doesn't show it again (1.8h).
    await expect(page).not.toHaveURL(/error=/);
    await expect(page.locator("main").getByRole("alert")).toHaveCount(1);
    await page.reload();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    // Failing the same action a second time clears the URL again.
    for (let i = 0; i < 2; i++) {
      await page.goto("/");
      await page.getByLabel("Group name").evaluate((el) => el.removeAttribute("maxlength"));
      await page.getByLabel("Group name").fill("g".repeat(61));
      await page.getByRole("button", { name: "Start the group" }).click();
      await expect(page.locator("main").getByRole("alert")).toHaveCount(1);
      await expect(page).not.toHaveURL(/error=/);
    }
    await page.reload();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await page.goto("/");
    await page.getByLabel("Group name").fill(groupName);
    // A double tap must not start two groups (the button is disabled while the first request runs).
    await page.getByRole("button", { name: "Start the group" }).dblclick();
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
    expect((await db.from("groups").select("id").eq("name", groupName)).data).toHaveLength(1);
    await expect(page.getByRole("heading", { name: "What was the first night out?" })).toBeVisible();

    await page.goto("/");
    await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  } finally {
    await db.from("groups").delete().eq("name", groupName);
  }
});

test("a user in two groups sees both on /", async ({ page }) => {
  const db = admin();
  const stamp = Date.now();
  const names = [`E2E first ${stamp}`, `E2E second ${stamp}`];
  try {
    await signIn(page, `e2e-home-two-${stamp}@example.com`);
    await allowGroupCreator(`e2e-home-two-${stamp}@example.com`);
    await finishProfile(page, "Twyla");
    await expect(page.getByRole("heading", { name: "Start a group" })).toBeVisible();
    await page.getByLabel("Group name").fill(names[0]);
    await page.getByRole("button", { name: "Start the group" }).click();
    await expect(page.getByRole("heading", { name: "What was the first night out?" })).toBeVisible();

    // There's no button for a second group inside a group, so add one with the service role.
    // Find this run's user through the group they just started (its name is unique to this run).
    const { data: first } = await db.from("groups").select("created_by").eq("name", names[0]).single();
    const userId = first!.created_by as string;
    const { data: group } = await db.from("groups").insert({ name: names[1], created_by: userId }).select("id").single();
    await db.from("group_members").insert({ group_id: group!.id, user_id: userId, role: "owner" });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Your groups" })).toBeVisible();
    for (const n of names) await expect(page.getByRole("link", { name: n })).toBeVisible();
  } finally {
    for (const n of names) await db.from("groups").delete().eq("name", n);
  }
});

test("already signed in, /signin goes to / or to next", async ({ page }) => {
  await signIn(page, `e2e-home-again-${Date.now()}@example.com`);
  await finishProfile(page, "Aria");
  // Not on the allow-list, no group: home says so (ADR-0021).
  await expect(page.getByRole("heading", { name: "You’re not in a group yet" })).toBeVisible();

  await page.goto("/signin");
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/signin?next=/join/seedinvite01");
  await expect(page).toHaveURL(/\/join\/seedinvite01$/);
  await expect(page.getByRole("heading", { name: "Join The Regulars" })).toBeVisible();
});

test("signed in but never named: /signin and / ask for the name before going on", async ({ page }) => {
  const email = `e2e-home-noname-${Date.now()}@example.com`;
  await signIn(page, email);
  await expect(page.getByLabel("Your name")).toBeVisible();
  // Leave before naming: the session cookie stays, the profile has no name.
  await page.goto("/");
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByLabel("Your name")).toBeVisible();
  await page.goto("/signin?next=/join/seedinvite01");
  await expect(page.getByLabel("Your name")).toBeVisible();
  await finishProfile(page, "Noor");
  // Named now: the pending invite still wins.
  await expect(page).toHaveURL(/\/join\/seedinvite01$/);
});

test("a user not on the allow-list sees no Start a group, and the database refuses a direct insert (1.8f)", async ({ page }) => {
  const email = `e2e-home-notallowed-${Date.now()}@example.com`;
  const groupName = `E2E not allowed ${Date.now()}`;
  await signIn(page, email);
  await finishProfile(page, "Nell");
  await expect(page.getByRole("heading", { name: "You’re not in a group yet" })).toBeVisible();
  await expect(page.getByText("Ask a friend for their group’s invite link.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Group name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start the group" })).toHaveCount(0);

  // Bypass the UI: a real session for this user inserting straight through the API is refused by RLS.
  const db = admin();
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const user = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data: session, error: authError } = await user.auth.verifyOtp({ email, token: link!.properties!.email_otp, type: "email" });
  expect(authError).toBeNull();
  const { error } = await user.from("groups").insert({ name: groupName, created_by: session.user!.id });
  expect(error?.code).toBe("42501");
  expect((await db.from("groups").select("id").eq("name", groupName)).data).toHaveLength(0);
});

// 1.8i: with exactly one group, / opens the newest event that has a counted photo, else the group page.
test("/ in one group opens the newest event with photos, else the group page", async ({ page }) => {
  const db = admin();
  const stamp = Date.now();
  const email = `e2e-home-land-${stamp}@example.com`;
  const withPhotos = await makeGroup(db, `E2E land photos ${stamp}`, [
    ["Newest, only a duplicate", "2027-03-03", ["duplicate"]],
    ["Newest with photos", "2027-02-02", ["ready", "duplicate"]],
    ["Older with photos", "2027-01-01", ["ready"]],
    ["Newer, empty", "2027-04-04", []],
  ]);
  const empty = await makeGroup(db, `E2E land empty ${stamp}`, [["No photos", "2027-01-01", []]]);
  try {
    await signIn(page, email);
    await finishProfile(page, "Lando");
    await expect(page.getByRole("heading", { name: "You’re not in a group yet" })).toBeVisible();
    const { data: users } = await db.auth.admin.listUsers({ perPage: 1000 });
    const me = users.users.find((u) => u.email === email)!.id;

    await db.from("group_members").insert({ group_id: withPhotos.id, user_id: me, role: "member" });
    await page.goto("/");
    await expect(page).toHaveURL(new RegExp(`/events/${withPhotos.eventIds[1]}$`));

    await db.from("group_members").delete().eq("user_id", me);
    await db.from("group_members").insert({ group_id: empty.id, user_id: me, role: "member" });
    await page.goto("/");
    await expect(page).toHaveURL(new RegExp(`/groups/${empty.id}$`));
  } finally {
    await db.from("groups").delete().in("id", [withPhotos.id, empty.id]);
  }
});

test("/signin?next keeps going where it points, even with an event to land on", async ({ page }) => {
  const db = admin();
  const g = await makeGroup(db, `E2E next ${Date.now()}`, [["Has photos", "2027-01-01", ["ready"]]]);
  try {
    await signIn(page, `e2e-home-next-${Date.now()}@example.com`, `/signin?next=/join/${g.code}`);
    await finishProfile(page, "Nexa");
    await expect(page).toHaveURL(new RegExp(`/join/${g.code}$`));
    await page.goto("/signin?next=/join/seedinvite01");
    await expect(page).toHaveURL(/\/join\/seedinvite01$/);
  } finally {
    await db.from("groups").delete().eq("id", g.id);
  }
});
