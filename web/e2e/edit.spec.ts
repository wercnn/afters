import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";
type StorageState = Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>;
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

// Edit the event's name and date (1.8yda): only the group's owner. RLS is checked in supabase/tests/rls.test.sql ("member cannot change events", "owner can change events").
test.beforeAll(waitForCodeTemplate);
const STAMP = Date.now();
let admin: SupabaseClient;
const people = { olive: { email: `e2e-edit-olive-${STAMP}@example.com`, name: "Olive", id: "", state: undefined as StorageState | undefined },
  sam: { email: `e2e-edit-sam-${STAMP}@example.com`, name: "Sam", id: "", state: undefined as StorageState | undefined } };

// Each person signs in once; every test opens its own context from the saved session.
test.beforeAll(async ({ browser }) => {
  admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  for (const p of Object.values(people)) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, p.email);
    await finishProfile(page, p.name);
    await expect(page.getByRole("button", { name: "That’s me" })).toBeHidden();
    p.state = await context.storageState();
    await context.close();
    const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: p.email });
    p.id = link!.user!.id;
  }
});

// Its own group with one event: Olive owns it, Sam is a member.
async function world(tag: string) {
  const group = await makeGroup(admin, `Edit ${tag} ${STAMP}`, [[`Night ${tag} ${STAMP}`, "2026-12-23", []]]);
  await admin.from("group_members").insert([
    { group_id: group.id, user_id: people.olive.id, role: "owner" },
    { group_id: group.id, user_id: people.sam.id, role: "member" },
  ]);
  return { ...group, eventId: group.eventIds[0], title: `Night ${tag} ${STAMP}` };
}
async function open(browser: Browser, who: keyof typeof people, path: string, options: Record<string, unknown> = {}) {
  const context = await browser.newContext({ storageState: people[who].state, ...options });
  const page = await context.newPage();
  await page.goto(path);
  return { context, page };
}
// The form's parts (exact: the Edit buttons' own labels contain "name" too).
const form = (page: Page) => ({
  name: page.getByLabel("Event name", { exact: true }), date: page.getByLabel("Date", { exact: true }),
  save: page.getByRole("button", { name: "Save", exact: true }), alert: page.locator("form").getByRole("alert"),
  h1: page.getByRole("heading", { level: 1 }),
});
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

const EVENT_EDIT = "Edit event name and date";
const WEIRD = "Soirée 🎉 誕生日";

test("event: only the group's owner can edit; Save updates the page, the menu and the tab; a reload keeps it", async ({ browser }) => {
  test.setTimeout(180_000);
  const w = await world("event");
  const member = await open(browser, "sam", `/events/${w.eventId}`);
  const owner = await open(browser, "olive", `/events/${w.eventId}`, { viewport: { width: 1280, height: 800 } });
  const page = owner.page; const f = form(page);
  try {
    // A member sees no Edit for the event.
    await expect(form(member.page).h1).toHaveText(w.title);
    await expect(member.page.getByRole("button", { name: EVENT_EDIT })).toHaveCount(0);

    const edit = page.getByRole("button", { name: EVENT_EDIT });
    await expect(page).toHaveTitle(new RegExp(`^${w.title} · `));

    // Cancel and Escape go back without saving; focus returns to Edit.
    await edit.click();
    await expect(f.name).toBeFocused();
    await f.name.fill("Not saved");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(f.h1).toHaveText(w.title);
    await expect(edit).toBeFocused();
    await edit.click(); await f.name.fill("Not saved either");
    await page.keyboard.press("Escape");
    await expect(f.name).toHaveCount(0);
    await expect(f.h1).toHaveText(w.title);
    await expect(edit).toBeFocused();

    // Empty and whitespace-only are refused (required blocks empty; the server refuses blanks), with what was typed kept.
    await edit.click();
    await f.name.fill(""); await f.save.click();
    await expect(f.name).toBeFocused(); // the browser's "required" bubble; nothing was sent
    await f.name.fill("   "); await f.save.click();
    await expect(f.alert).toContainText("1 to 80 characters");
    await expect(f.name).toHaveValue("   ");
    // 81 characters: the count turns red and Save is off; 80 emoji are fine (counted as characters). A forced submit is refused by the server.
    await f.name.fill(""); await f.name.pressSequentially("x".repeat(81));
    await expect(page.getByText("81/80")).toBeVisible();
    await expect(f.save).toBeDisabled();
    await f.save.evaluate((b: HTMLButtonElement) => { b.disabled = false; b.removeAttribute("aria-disabled"); b.click(); });
    await expect(f.alert).toContainText("1 to 80 characters");
    await f.name.fill("🎉".repeat(80));
    await expect(f.save).toBeEnabled();
    await f.name.fill("\u200b\u2060"); await f.save.click(); // only invisible characters: refused like blanks
    await expect(f.alert).toContainText("1 to 80 characters");
    expect((await admin.from("events").select("title").eq("id", w.eventId).single()).data?.title).toBe(w.title);
    await page.keyboard.press("Escape");

    // Save with emoji and non-Latin text, and a new date; double submit sends one request.
    await edit.click();
    await f.name.fill(`${WEIRD} ${STAMP}`); await f.date.fill("2026-11-05");
    const posts: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) posts.push(r.url()); });
    await f.save.dblclick();
    await expect(page.getByText("✓ Saved")).toBeVisible();
    await expect(f.h1).toHaveText(`${WEIRD} ${STAMP}`);
    await expect(page.getByRole("time")).toHaveText(/05 NOV ’26/);
    await expect(page.getByTestId("sidebar").getByRole("link", { name: new RegExp(`${WEIRD} ${STAMP}`) })).toContainText("5 Nov");
    await expect(page).toHaveTitle(new RegExp(`^${WEIRD} ${STAMP} · `));
    expect(posts).toHaveLength(1);
    await expect(edit).toBeFocused();
    await expect(page.getByText("✓ Saved")).toBeHidden({ timeout: 6000 }); // about 3 s
    await page.reload();
    await expect(f.h1).toHaveText(`${WEIRD} ${STAMP}`);
    // Demoted while the form is open: RLS refuses (no row changes); the form stays open with the typed value, no redirect.
    await edit.click(); await f.name.fill("Typed while demoted");
    await admin.from("group_members").update({ role: "member" }).eq("group_id", w.id).eq("user_id", people.olive.id);
    await f.save.click();
    await expect(f.alert).toHaveText("Couldn’t save. Please try again.");
    await expect(f.name).toHaveValue("Typed while demoted");
    await expect(page).toHaveURL(new RegExp(`/events/${w.eventId}$`));
    expect((await admin.from("events").select("title").eq("id", w.eventId).single()).data?.title).toBe(`${WEIRD} ${STAMP}`);
    // Signed out mid-edit: the same message, Save usable again, still no redirect.
    await owner.context.clearCookies(); await f.save.click();
    await expect(f.alert).toHaveText("Couldn’t save. Please try again.");
    await expect(f.save).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`/events/${w.eventId}$`));
    await member.page.reload(); // the member sees it too
    await expect(form(member.page).h1).toHaveText(`${WEIRD} ${STAMP}`);
  } finally {
    await owner.context.close(); await member.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

test("phone (390 px): the event form fits, with no sideways scroll", async ({ browser }) => {
  test.setTimeout(180_000);
  const w = await world("phone");
  const owner = await open(browser, "olive", `/events/${w.eventId}`, IPHONE);
  const page = owner.page; const f = form(page);
  try {
    await page.getByRole("button", { name: EVENT_EDIT }).click();
    await f.name.fill("A long event name to see it wrap on a narrow phone screen 🎉 誕生日");
    expect(await noSideScroll(page)).toBe(true);
    expect(await f.name.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    await f.name.fill(`Phone ${WEIRD}`);
    await f.save.click();
    await expect(page.getByText("✓ Saved")).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
  } finally {
    await owner.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});
