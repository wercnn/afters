import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

// Remove a member (owner) and Leave group (everyone else), 1.8yhb. Both are on the Group settings page, in the member list.
test.beforeAll(waitForCodeTemplate);
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const NOT_HERE = (page: Page) => page.getByRole("heading", { name: "This page isn’t here" });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

// A group with an owner (Ola) and one or two members, each signed in in their own browser context. Photos: one by Mia.
async function setup(browser: Browser, opts: { phone?: boolean; third?: boolean } = {}) {
  const db = admin();
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const g = await makeGroup(db, `Crew ${stamp}`, [["Night", "2026-12-01", []]]);
  const people: Record<string, { page: Page; id: string }> = {};
  const names = ["Ola", "Mia", ...(opts.third ? ["Kai"] : [])];
  for (const name of names) {
    const ctx = await browser.newContext(opts.phone ? IPHONE : { viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const email = `e2e-lr-${name.toLowerCase()}-${stamp}@example.com`;
    await signIn(page, email);
    await finishProfile(page, name);
    await expect(page.getByText(`Signed in as ${name}`, { exact: true })).toBeVisible();
    const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
    const id = link!.user!.id;
    await db.from("group_members").insert({ group_id: g.id, user_id: id, role: name === "Ola" ? "owner" : "member" });
    people[name] = { page, id };
  }
  await db.from("photos").insert({ event_id: g.eventIds[0], uploader_id: people.Mia.id, storage_key: `x/${stamp}/mia`, sha256: `mia-${stamp}`, status: "ready" });
  const url = `/groups/${g.id}/settings`;
  const row = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name });
  const cleanup = async () => { await db.from("groups").delete().eq("id", g.id); };
  return { db, g, people, url, row, cleanup };
}

test("the owner removes a member: Keep and Escape cancel, Remove works, the count drops, the member gets a 404", async ({ browser }) => {
  const s = await setup(browser, { third: true });
  try {
    const owner = s.people.Ola.page;
    await owner.goto(s.url);
    const mia = s.row(owner, "Mia");
    // The owner has no Leave and no Remove on their own row; others have Remove.
    await expect(owner.getByRole("button", { name: /^Leave/ })).toHaveCount(0);
    await expect(s.row(owner, "Ola")).not.toContainText("Remove");
    await expect(owner.getByRole("button", { name: "Remove Mia" })).toBeVisible();
    await expect(owner.getByTestId("sidebar").getByText("3 members")).toBeVisible();

    await owner.getByRole("button", { name: "Remove Mia" }).click();
    await expect(mia).toContainText(/Remove Mia from Crew .*\?/);
    await expect(mia).toContainText("Their photos stay. They can come back only with an invite link.");
    await mia.getByRole("button", { name: "Keep" }).click();
    await expect(owner.getByRole("button", { name: "Remove Mia" })).toBeFocused();
    await expect(owner.getByText("Their photos stay.")).toHaveCount(0);

    await owner.getByRole("button", { name: "Remove Mia" }).click();
    await expect(owner.getByText("Their photos stay.")).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(owner.getByText("Their photos stay.")).toHaveCount(0);
    await expect(owner.getByRole("button", { name: "Remove Mia" })).toBeFocused();
    await expect(s.row(owner, "Mia")).toHaveCount(1);

    // A double tap on the red Remove is one effect: no error from a second, refused request.
    await owner.getByRole("button", { name: "Remove Mia" }).click();
    await owner.getByRole("button", { name: "Remove", exact: true }).dblclick();
    await expect(owner.getByText("Mia", { exact: true })).toHaveCount(0);
    await expect(owner.getByText(/Couldn’t remove them/)).toHaveCount(0);
    await expect(owner.getByTestId("sidebar").getByText("2 members")).toBeVisible();
    await expect(owner.getByRole("heading", { name: "2 members" })).toBeVisible();

    // Mia is now a non-member: the group, settings and event pages are 404s. Her photo stays.
    const mp = s.people.Mia.page;
    for (const path of [s.url, `/groups/${s.g.id}`, `/events/${s.g.eventIds[0]}`]) {
      await mp.goto(path);
      await expect(NOT_HERE(mp)).toBeVisible();
    }
    const { count } = await s.db.from("photos").select("id", { count: "exact", head: true }).eq("uploader_id", s.people.Mia.id);
    expect(count).toBe(1);
  } finally { await s.cleanup(); }
});

test("a member leaves: Stay cancels, Leave goes home, their photo stays; a member sees no Remove", async ({ browser }) => {
  const s = await setup(browser);
  try {
    const mia = s.people.Mia.page;
    await mia.goto(s.url);
    await expect(mia.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
    await mia.getByRole("button", { name: /^Leave Crew/ }).click();
    await expect(mia.getByText(/^Leave Crew .*\?$/)).toBeVisible();
    await expect(mia.getByText("Your photos stay in the group unless you delete them first. You’ll need a new invite to come back.")).toBeVisible();
    await mia.getByRole("button", { name: "Stay" }).click();
    await expect(mia.getByRole("button", { name: /^Leave Crew/ })).toBeFocused();
    await mia.getByRole("button", { name: /^Leave Crew/ }).click();
    await mia.keyboard.press("Escape");
    await expect(mia.getByText("Your photos stay in the group")).toHaveCount(0);

    await mia.getByRole("button", { name: /^Leave Crew/ }).click();
    await mia.getByRole("button", { name: "Leave group" }).dblclick();
    await expect(mia).toHaveURL("/");
    const { data: rows } = await s.db.from("group_members").select("user_id").eq("group_id", s.g.id);
    expect(rows!.map((r) => r.user_id)).toEqual([s.people.Ola.id]);
    const { count } = await s.db.from("photos").select("id", { count: "exact", head: true }).eq("uploader_id", s.people.Mia.id);
    expect(count).toBe(1);
    // The owner still sees the group (and Mia's photo row is in its event).
    await s.people.Ola.page.goto(s.url);
    await expect(s.people.Ola.page.getByRole("heading", { name: "1 member" })).toBeVisible();
  } finally { await s.cleanup(); }
});

test("Remove fails when the owner was demoted meanwhile: a message shows and the row stays", async ({ browser }) => {
  const s = await setup(browser);
  try {
    const owner = s.people.Ola.page;
    await owner.goto(s.url);
    await owner.getByRole("button", { name: "Remove Mia" }).click();
    await s.db.from("group_members").update({ role: "member" }).eq("group_id", s.g.id).eq("user_id", s.people.Ola.id);
    await owner.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(owner.getByText(/Couldn’t remove them/)).toBeVisible();
    // Not stuck: the button works again and backing out shows the row.
    await expect(owner.getByRole("button", { name: "Remove", exact: true })).toBeEnabled();
    await owner.getByRole("button", { name: "Keep" }).click();
    await expect(s.row(owner, "Mia")).toContainText("Mia");
    // Asking again does not show the old refusal.
    await owner.getByRole("button", { name: "Remove Mia" }).click();
    await expect(owner.getByText("Their photos stay.")).toBeVisible();
    await expect(owner.getByText(/Couldn’t remove them/)).toHaveCount(0);
    const { count } = await s.db.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", s.g.id);
    expect(count).toBe(2);
  } finally { await s.cleanup(); }
});

test("Keep and Escape are off while the request runs", async ({ browser }) => {
  const s = await setup(browser);
  try {
    const owner = s.people.Ola.page;
    await owner.goto(s.url);
    await owner.getByRole("button", { name: "Remove Mia" }).click();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    await owner.route(s.url, async (route) => {
      if (route.request().method() === "POST") await gate;
      await route.continue();
    });
    await owner.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(owner.getByRole("button", { name: "Keep" })).toBeDisabled();
    await owner.keyboard.press("Escape");
    await expect(owner.getByText("Their photos stay.")).toBeVisible();
    release();
    await expect(owner.getByText("Mia", { exact: true })).toHaveCount(0);
  } finally { await s.cleanup(); }
});

test.describe("phone", () => {
  test("the confirm rows fit at 390 px", async ({ browser }) => {
    const s = await setup(browser, { phone: true });
    try {
      const owner = s.people.Ola.page;
      await owner.goto(s.url);
      await owner.getByRole("button", { name: "Remove Mia" }).tap();
      await expect(owner.getByRole("button", { name: "Keep" })).toBeVisible();
      expect(await noSideScroll(owner)).toBe(true);
      const mia = s.people.Mia.page;
      await mia.goto(s.url);
      await mia.getByRole("button", { name: /^Leave Crew/ }).tap();
      await expect(mia.getByRole("button", { name: "Leave group" })).toBeVisible();
      expect(await noSideScroll(mia)).toBe(true);
      await mia.getByRole("button", { name: "Stay" }).tap();
      expect(await noSideScroll(mia)).toBe(true);
    } finally { await s.cleanup(); }
  });
});
