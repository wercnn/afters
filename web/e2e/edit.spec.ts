import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";
type StorageState = Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>;
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

// Edit names (1.8yda, 1.8ydb): the event's name and date and the group name by the group's owner; your own name by anyone. RLS is checked in supabase/tests/rls.test.sql ("member cannot change events", "owner can change events").
test.beforeAll(waitForCodeTemplate);
// Clicks and fills have no timeout by default, so a locator that never resolves would hang until the test's 180 s; bound them (and page loads, which also have none) so a failure names its step.
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });
const STAMP = Date.now();
let admin: SupabaseClient;
const people = { olive: { email: `e2e-edit-olive-${STAMP}@example.com`, name: "Olive", id: "", state: undefined as StorageState | undefined },
  sam: { email: `e2e-edit-sam-${STAMP}@example.com`, name: "Sam", id: "", state: undefined as StorageState | undefined } };

// Each person signs in once; every test opens its own context from the saved session.
test.beforeAll(async ({ browser }) => {
  admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // A fresh pair of users per run, so `--repeat-each` works (a second sign-in of the same email skips the name step).
  const u = Math.random().toString(36).slice(2, 8);
  for (const p of Object.values(people)) {
    p.email = p.email.replace('@', u + '@');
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
const GROUP_EDIT = "Edit group name";
const ME_EDIT = "Change name";
const YOU = "Your account";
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
    await expect(member.page.getByRole("button", { name: GROUP_EDIT })).toHaveCount(0);
    await member.page.getByRole("button", { name: YOU }).click();
    await expect(member.page.getByRole("button", { name: ME_EDIT })).toBeVisible();
    await member.page.keyboard.press("Escape");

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
    await expect(page.getByText(/\d+\/80/)).toBeHidden(); // the count is hidden far from the limit
    // 81 characters: the count turns red and Save is off; 80 emoji are fine (counted as characters). A forced submit is refused by the server.
    await f.name.fill("x".repeat(69)); await expect(page.getByText("69/80")).toBeHidden();
    await f.name.fill("x".repeat(70)); await expect(page.getByText("70/80")).toBeVisible(); // shown from limit - 10
    await f.name.fill(`  ${"x".repeat(69)}  `); await expect(page.getByText(/\d+\/80/)).toBeHidden(); // spaces are not counted, as on the server
    await f.name.fill(""); await f.name.pressSequentially("x".repeat(81));
    await expect(page.getByText("81/80")).toBeVisible();
    await expect(f.save).toBeDisabled();
    await f.name.fill(`${"x".repeat(80)}   `); // 80 plus trailing spaces: the trimmed count is 80, so Save is on
    await expect(f.save).toBeEnabled();
    await f.name.fill("x".repeat(81));
    await f.save.evaluate((b: HTMLButtonElement) => { b.disabled = false; b.removeAttribute("aria-disabled"); b.click(); });
    await expect(f.alert).toContainText("1 to 80 characters");
    await f.name.fill("🎉".repeat(80));
    await expect(f.save).toBeEnabled();
    await f.name.fill("\u200b\u2060"); await f.save.click(); // only invisible characters: refused like blanks
    await expect(f.alert).toContainText("1 to 80 characters");
    expect((await admin.from("events").select("title").eq("id", w.eventId).single()).data?.title).toBe(w.title);
    // A refused Save disabled the button while it sent, which could drop focus to the page, where Escape isn't heard.
    // The form puts focus back in the field (1.8xk), so the keyboard user can press Escape straight away.
    await expect(f.name).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(f.name).toHaveCount(0);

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
    await expect(page.getByText("✓ Saved")).toBeHidden({ timeout: 6000 }); // about 3 s
    await expect(edit).toBeVisible(); // Edit is back where it was
    await expect(edit).toBeFocused(); // and takes focus once "✓ Saved" is gone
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

// The sidebar's forms: the label is the field's exact name, Save/Cancel are inside the sidebar.
async function editInSidebar(page: Page, edit: string, label: string, max: number, side = page.getByTestId("sidebar")) {
  const field = side.getByLabel(label, { exact: true });
  const save = side.getByRole("button", { name: "Save", exact: true });
  const alert = side.getByRole("alert");
  await side.getByRole("button", { name: edit }).click();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape"); // Escape is Cancel; focus returns to Edit
  await expect(field).toHaveCount(0);
  await expect(side.getByRole("button", { name: edit })).toBeFocused();
  await side.getByRole("button", { name: edit }).click();
  await side.getByRole("button", { name: "Cancel" }).click();
  await side.getByRole("button", { name: edit }).click();
  await field.fill(" \t "); await save.click(); // blank: refused, form stays
  await expect(alert).toContainText(`1 to ${max} characters`);
  await field.fill("n".repeat(max + 1));
  await expect(save).toBeDisabled();
  await field.fill(`${WEIRD} ${STAMP}`);
  await save.dblclick(); // double submit: one save
  return side;
}

const GEAR = "Group settings";
test("group name: only the owner edits it, on the settings page; emoji and non-Latin text; the menu updates", async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await world("group");
  const member = await open(browser, "sam", `/groups/${w.id}`);
  const owner = await open(browser, "olive", `/groups/${w.id}`, { viewport: { width: 1280, height: 800 } });
  try {
    await member.page.getByRole("button", { name: YOU }).click();
    await expect(member.page.getByRole("button", { name: ME_EDIT })).toBeVisible();
    await member.page.keyboard.press("Escape");
    await expect(member.page.getByRole("button", { name: GROUP_EDIT })).toHaveCount(0); // no Edit in the sidebar any more
    await member.page.getByRole("link", { name: GEAR }).click();
    await expect(member.page.getByRole("heading", { name: "Group settings", level: 1 })).toBeVisible();
    await expect(member.page.getByRole("button", { name: GROUP_EDIT })).toHaveCount(0); // a member sees no Edit
    await owner.page.getByTestId("sidebar").getByRole("link", { name: GEAR }).click();
    await expect(owner.page).toHaveURL(`/groups/${w.id}/settings`);
    const main = owner.page.getByRole("main");
    await editInSidebar(owner.page, GROUP_EDIT, "Group name", 60, main);
    await expect(main.getByTestId("group-name")).toHaveText(`${WEIRD} ${STAMP}`);
    await expect(owner.page.getByTestId("sidebar").getByRole("link", { name: `${WEIRD} ${STAMP}` })).toBeVisible();
    await expect(main.getByRole("button", { name: GROUP_EDIT })).toBeFocused();
    expect((await admin.from("groups").select("name").eq("id", w.id).single()).data?.name).toBe(`${WEIRD} ${STAMP}`);
    await member.page.reload();
    await expect(member.page.getByTestId("sidebar").getByRole("link", { name: `${WEIRD} ${STAMP}` })).toBeVisible();
    await expect(member.page.getByTestId("group-name")).toHaveText(`${WEIRD} ${STAMP}`);
    // Demoted: RLS refuses, the form stays open with the typed value.
    await admin.from("group_members").update({ role: "member" }).eq("group_id", w.id).eq("user_id", people.olive.id);
    await main.getByRole("button", { name: GROUP_EDIT }).click(); await main.getByLabel("Group name", { exact: true }).fill("Typed while demoted");
    await main.getByRole("button", { name: "Save", exact: true }).click();
    await expect(main.getByRole("alert")).toHaveText("Couldn’t save. Please try again.");
    await expect(main.getByLabel("Group name", { exact: true })).toHaveValue("Typed while demoted");
  } finally {
    await owner.context.close(); await member.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

test("your name: anyone edits their own, in the \"you\" panel", async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await world("me");
  const sam = await open(browser, "sam", `/groups/${w.id}`, { viewport: { width: 1280, height: 800 } });
  try {
    await expect(page_side(sam.page).getByRole("button", { name: ME_EDIT })).toHaveCount(0); // no longer in the sidebar
    await sam.page.getByRole("button", { name: YOU }).click();
    const panel = sam.page.getByRole("dialog", { name: YOU });
    await editInSidebar(sam.page, ME_EDIT, "Your name", 40, panel);
    await expect(panel.getByText(`${WEIRD} ${STAMP}`, { exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: ME_EDIT })).toBeFocused();
    expect((await admin.from("profiles").select("display_name").eq("id", people.sam.id).single()).data?.display_name).toBe(`${WEIRD} ${STAMP}`);
  } finally {
    await sam.context.close();
    await admin.from("profiles").update({ display_name: "Sam" }).eq("id", people.sam.id);
    await admin.from("groups").delete().eq("id", w.id);
  }
});
const page_side = (page: Page) => page.getByTestId("sidebar");

test("phone (390 px): the forms fit; Escape closes a form; Back closes the menu", async ({ browser }) => {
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
    // Group name: the form on the settings page fits; Escape closes it.
    await page.goto(`/groups/${w.id}/settings`);
    await page.getByRole("button", { name: GROUP_EDIT }).click();
    await expect(page.getByLabel("Group name", { exact: true })).toBeInViewport({ ratio: 1 });
    expect(await noSideScroll(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Group name", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "All events" }).click();
    const menu = page.getByRole("dialog");
    await expect(menu.getByRole("button", { name: GROUP_EDIT })).toHaveCount(0); // the menu has the gear, not Edit
    await expect(menu.getByRole("button", { name: ME_EDIT })).toHaveCount(0); // Change name lives in the "you" menu now (1.8yg)
    await page.goBack();
    await expect(menu).toBeHidden();
    expect(await noSideScroll(page)).toBe(true);
    // Your name: the form in the "you" panel fits the phone.
    await page.getByRole("button", { name: YOU }).click();
    const you = page.getByRole("dialog", { name: YOU });
    await you.getByRole("button", { name: ME_EDIT }).click();
    await expect(you.getByLabel("Your name", { exact: true })).toBeInViewport({ ratio: 1 });
    await you.getByRole("button", { name: "Cancel" }).click();
    expect(await noSideScroll(page)).toBe(true);
  } finally {
    await owner.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

// The name and the date are reachable by their labels (hidden from sight, not from screen readers), and the limit is read out.
test("event form: labels are linked, the limit is described, the name field has the title's font", async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await world("labels");
  const owner = await open(browser, "olive", `/events/${w.eventId}`, { viewport: { width: 1280, height: 800 } });
  const page = owner.page; const f = form(page);
  try {
    const h1 = await f.h1.evaluate((el) => { const c = getComputedStyle(el); return [c.fontFamily, c.fontSize, c.fontWeight, c.lineHeight]; });
    await page.getByRole("button", { name: EVENT_EDIT }).click();
    await expect(f.name).toBeVisible(); await expect(f.date).toBeVisible();
    await expect(page.getByText("Event name", { exact: true })).not.toBeInViewport(); // the visible labels are gone (sr-only)
    expect(await f.name.evaluate((el) => { const c = getComputedStyle(el); return [c.fontFamily, c.fontSize, c.fontWeight, c.lineHeight]; })).toEqual(h1);
    await expect(f.name).toHaveAccessibleDescription("Up to 80 characters");
  } finally {
    await owner.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

// Saving and opening the form leave the page where it is (chips row y), at a phone's and a computer's width.
for (const [label, options] of [["390 px", IPHONE], ["1280 px", { viewport: { width: 1280, height: 800 } }]] as const) {
  test(`event form: the chips row does not move when opening or saving (${label})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const w = await world(`move${label.slice(0, 3)}`);
    const owner = await open(browser, "olive", `/events/${w.eventId}`, options);
    const page = owner.page; const f = form(page);
    const chipsY = async () => (await page.getByRole("group", { name: "Photos by" }).boundingBox())!.y;
    const edit = page.getByRole("button", { name: EVENT_EDIT });
    try {
      const before = await chipsY();
      // Edit's place, measured while it is shown: hidden under "✓ Saved" it leaves the accessibility tree, so a role locator can't find it then.
      const rect = (l: typeof edit) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, height: r.height }; });
      const editBox = await rect(edit);
      await edit.click(); await expect(f.name).toBeVisible();
      expect(Math.abs((await chipsY()) - before)).toBeLessThanOrEqual(6); // a few px: the date row's buttons are 48 px, not 44
      await f.name.fill(`${w.title} x`);
      await f.save.click();
      const saved = page.getByText("✓ Saved");
      await expect(saved).toBeVisible();
      expect(Math.abs((await chipsY()) - before)).toBeLessThanOrEqual(1); // saved in Edit's place: nothing moves
      const savedBox = await rect(saved);
      expect(Math.abs(savedBox!.x - editBox!.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(savedBox!.y + savedBox!.height / 2 - (editBox!.y + editBox!.height / 2))).toBeLessThanOrEqual(2);
      expect(await noSideScroll(page)).toBe(true);
      await expect(saved).toBeHidden({ timeout: 6000 });
      expect(Math.abs((await chipsY()) - before)).toBeLessThanOrEqual(1);
    } finally {
      await owner.context.close();
      await admin.from("groups").delete().eq("id", w.id);
    }
  });
}
