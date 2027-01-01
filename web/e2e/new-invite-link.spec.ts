import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

// New invite link (owner), 1.8yhc. On Group settings, in the Invite section.
test.beforeAll(waitForCodeTemplate);
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

async function setup(browser: Browser, opts: { phone?: boolean } = {}) {
  const db = admin();
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const g = await makeGroup(db, `Link ${stamp}`, [["Night", "2026-12-01", []]]);
  const people: Record<string, Page> = {};
  const ids: Record<string, string> = {};
  for (const name of ["Ola", "Mia"]) {
    const ctx = await browser.newContext({ ...(opts.phone ? IPHONE : { viewport: { width: 1280, height: 800 } }), permissions: ["clipboard-read", "clipboard-write"] });
    const page = await ctx.newPage();
    const email = `e2e-nl-${name.toLowerCase()}-${stamp}@example.com`;
    await signIn(page, email);
    await finishProfile(page, name);
    await expect(page.getByText(`Signed in as ${name}`, { exact: true })).toBeVisible();
    const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
    await db.from("group_members").insert({ group_id: g.id, user_id: link!.user!.id, role: name === "Ola" ? "owner" : "member" });
    people[name] = page;
    ids[name] = link!.user!.id;
  }
  const codeNow = async () => (await db.from("groups").select("invite_code").eq("id", g.id).single()).data!.invite_code as string;
  return { db, g, people, ids, url: `/groups/${g.id}/settings`, codeNow, cleanup: async () => { await db.from("groups").delete().eq("id", g.id); } };
}

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const QUESTION = "Make a new invite link?";

test("the owner makes a new link: Keep and Escape cancel, the old link dies, the new one works, copies follow", async ({ browser }) => {
  const s = await setup(browser);
  try {
    const owner = s.people.Ola;
    await owner.goto(s.url);
    const oldCode = s.g.code;
    await owner.getByRole("button", { name: "Copy invite link" }).click();
    expect(await clipboard(owner)).toMatch(new RegExp(`/join/${oldCode}$`));

    const newLink = owner.getByRole("button", { name: "New link" });
    await newLink.click();
    await expect(owner.getByText(QUESTION)).toBeVisible();
    await expect(owner.getByText("The old link stops working. People already in the group stay.")).toBeVisible();
    await owner.getByRole("button", { name: "Keep" }).click();
    await expect(owner.getByText(QUESTION)).toHaveCount(0);
    await expect(newLink).toBeFocused();
    await newLink.click();
    await owner.keyboard.press("Escape");
    await expect(owner.getByText(QUESTION)).toHaveCount(0);
    await expect(newLink).toBeFocused();
    expect(await s.codeNow()).toBe(oldCode);

    // A double tap on the red button makes one new code (and no error from a second, refused request).
    await newLink.click();
    await owner.getByRole("button", { name: "Make new link" }).dblclick();
    await expect(owner.getByText("✓ New link made")).toBeVisible();
    await expect(owner.getByText("Couldn’t make a new link")).toHaveCount(0);
    const newCode = await s.codeNow();
    expect(newCode).toMatch(/^[0-9a-f]{12}$/);
    expect(newCode).not.toBe(oldCode);
    // The note goes after about 3 s and the button is back.
    await expect(owner.getByText("✓ New link made")).toHaveCount(0, { timeout: 6000 });
    await expect(newLink).toBeVisible();

    // Copy invite link, and the sidebar's Invite friends, copy the new link.
    await owner.getByRole("button", { name: "Copy invite link" }).click();
    expect(await clipboard(owner)).toMatch(new RegExp(`/join/${newCode}$`));
    await owner.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click();
    await expect(owner.getByTestId("sidebar").getByRole("button", { name: "Link copied" })).toBeVisible();
    expect(await clipboard(owner)).toMatch(new RegExp(`/join/${newCode}$`));

    // A new person: the old link is refused, the new one joins.
    const ctx = await browser.newContext();
    const fresh = await ctx.newPage();
    await signIn(fresh, `e2e-nl-new-${Date.now()}@example.com`);
    await finishProfile(fresh, "Zed");
    await expect(fresh.getByText("Signed in as Zed", { exact: true })).toBeVisible();
    await fresh.goto(`/join/${oldCode}`);
    await expect(fresh.getByRole("heading", { name: "This invite link doesn’t work" })).toBeVisible();
    await fresh.goto(`/join/${newCode}`);
    await fresh.getByRole("button", { name: /^Join / }).click();
    await fresh.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
    // People already in the group stay.
    await owner.reload();
    await expect(owner.getByRole("heading", { name: "3 members" })).toBeVisible();
  } finally { await s.cleanup(); }
});

test("a member sees no New link", async ({ browser }) => {
  const s = await setup(browser);
  try {
    await s.people.Mia.goto(s.url);
    await expect(s.people.Mia.getByRole("button", { name: "Copy invite link" })).toBeVisible();
    await expect(s.people.Mia.getByRole("button", { name: "New link" })).toHaveCount(0);
  } finally { await s.cleanup(); }
});

test("a refused attempt shows a message and leaves no stuck state", async ({ browser }) => {
  const s = await setup(browser);
  try {
    const owner = s.people.Ola;
    await owner.goto(s.url);
    await owner.getByRole("button", { name: "New link" }).click();
    // Ola stops being the owner behind the page's back (Mia takes over): the database refuses.
    await s.db.from("group_members").update({ role: "owner" }).eq("group_id", s.g.id).eq("user_id", s.ids.Mia);
    await s.db.from("group_members").update({ role: "member" }).eq("group_id", s.g.id).eq("user_id", s.ids.Ola);
    await owner.getByRole("button", { name: "Make new link" }).click();
    await expect(owner.getByText("Couldn’t make a new link")).toBeVisible();
    await expect(owner.getByRole("button", { name: "Make new link" })).toBeEnabled();
    await expect(owner.getByRole("button", { name: "Keep" })).toBeEnabled();
    // Asking again does not show the old refusal.
    await owner.getByRole("button", { name: "Keep" }).click();
    await owner.getByRole("button", { name: "New link" }).click();
    await expect(owner.getByText("Couldn’t make a new link")).toHaveCount(0);
    expect(await s.codeNow()).toBe(s.g.code);
  } finally { await s.cleanup(); }
});

test.describe("phone", () => {
  test("at 390 px the row fits, with the question and the note too", async ({ browser }) => {
    const s = await setup(browser, { phone: true });
    try {
      const owner = s.people.Ola;
      const fits = () => owner.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      await owner.goto(s.url);
      await expect(owner.getByRole("button", { name: "New link" })).toBeVisible();
      expect(await fits()).toBe(true);
      await owner.getByRole("button", { name: "New link" }).click();
      await expect(owner.getByRole("button", { name: "Make new link" })).toBeVisible();
      expect(await fits()).toBe(true);
      await owner.getByRole("button", { name: "Make new link" }).click();
      await expect(owner.getByText("✓ New link made")).toBeVisible();
      expect(await fits()).toBe(true);
    } finally { await s.cleanup(); }
  });
});
