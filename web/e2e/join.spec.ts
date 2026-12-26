import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { finishProfile, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("double-clicking Join makes exactly one membership and lands on the group page", async ({ page }) => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const email = `e2e-join-dbl-${Date.now()}@example.com`;
  await signIn(page, email, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Joy");
  // Slow the server action down so the pending state can be seen: the button must be disabled meanwhile.
  await page.route(/\/join\//, async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  const join = page.getByRole("button", { name: "Join The Regulars" });
  await join.click();
  await expect(join).toBeDisabled();
  await join.dblclick({ force: true, noWaitAfter: true }).catch(() => {});
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Page not found")).toHaveCount(0);
  const { data: users } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const me = users.users.find((u) => u.email === email)!;
  const { data } = await admin.from("group_members").select("group_id").eq("user_id", me.id);
  expect(data).toHaveLength(1);
});
