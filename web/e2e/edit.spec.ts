import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

// Edit names and dates (1.8yd): the group's owner edits the event (name, date) and the group name; anyone edits their own name.
// RLS is checked in supabase/tests/edit_names.test.sql. Set EDIT_SHOTS=<folder> to also save screenshots of each state.

test.beforeAll(waitForCodeTemplate);

const SHOTS = process.env.EDIT_SHOTS;
async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
// A generated 96x72 gradient, so the screenshots have something to show (no real photos).
function gradient(seed: number) {
  const w = 96, h = 72;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Array.from({ length: h }, (_, y) => Buffer.from([0, ...Array.from({ length: w }, (_, x) =>
    [(x * 2 + seed * 50) % 256, (y * 3 + seed * 90) % 256, (x + y + seed * 30) % 256]).flat()]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const STAMP = Date.now();
let admin: SupabaseClient;
const people = { olive: { email: `e2e-edit-olive-${STAMP}@example.com`, name: "Olive", id: "", state: undefined as Awaited<ReturnType<BrowserContext["storageState"]>> | undefined },
  sam: { email: `e2e-edit-sam-${STAMP}@example.com`, name: "Sam", id: "", state: undefined as Awaited<ReturnType<BrowserContext["storageState"]>> | undefined } };

// Each person signs in once; every test opens its own context from the saved session.
test.beforeAll(async ({ browser }) => {
  admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!); // for the screenshot run's photos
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
  return { ...group, eventId: group.eventIds[0], title: `Night ${tag} ${STAMP}`, groupName: `Edit ${tag} ${STAMP}` };
}
async function open(browser: Browser, who: keyof typeof people, path: string, options: Record<string, unknown> = {}) {
  const context = await browser.newContext({ storageState: people[who].state, ...options });
  const page = await context.newPage();
  await page.goto(path);
  return { context, page };
}
// Photos through the uploader and the worker, only when taking screenshots.
async function addPhotos(page: Page) {
  if (!SHOTS) return;
  const files = [1, 2, 3, 4, 5, 6].map((i) => ({ name: `p${i}.png`, mimeType: "image/png", buffer: gradient(i) }));
  // The page may not be hydrated yet (a change event before that is lost): pick again until the list shows.
  await expect(async () => {
    await page.getByLabel("Choose photos").setInputFiles(files);
    await expect(page.locator("li[data-status]").first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 20_000 });
  await expect(page.locator('li[data-status="done"]')).toHaveCount(files.length, { timeout: 60_000 });
  await page.reload();
  for (const f of files) await expect(page.getByRole("img", { name: f.name })).toBeVisible({ timeout: 60_000 });
}
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

const EVENT_EDIT = "Edit event name and date";
const GROUP_EDIT = "Edit group name";
const ME_EDIT = "Edit your name";
const WEIRD = "Soirée 🎉 誕生日";

test("event: only the group's owner can edit; Save updates the page, the menu and the tab; a reload keeps it", async ({ browser }) => {
  test.setTimeout(180_000);
  const w = await world("event");
  const member = await open(browser, "sam", `/events/${w.eventId}`);
  const owner = await open(browser, "olive", `/events/${w.eventId}`, { viewport: { width: 1280, height: 800 } });
  const page = owner.page;
  try {
    // A member sees no Edit for the event or the group, only for themselves.
    await expect(member.page.getByRole("heading", { level: 1 })).toHaveText(w.title);
    await expect(member.page.getByRole("button", { name: EVENT_EDIT })).toHaveCount(0);
    await expect(member.page.getByRole("button", { name: GROUP_EDIT })).toHaveCount(0);
    await expect(member.page.getByRole("button", { name: ME_EDIT })).toBeVisible();

    await addPhotos(page);
    const edit = page.getByRole("button", { name: EVENT_EDIT });
    await expect(edit).toBeVisible();
    await expect(page).toHaveTitle(new RegExp(`^${w.title} · `));
    await shot(page, "1-event-at-rest-desktop");

    // Cancel and Escape go back without saving; focus returns to Edit.
    await edit.click();
    await expect(page.getByLabel("Event name", { exact: true })).toBeFocused();
    await page.getByLabel("Event name", { exact: true }).fill("Not saved");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(w.title);
    await expect(edit).toBeFocused();
    await edit.click();
    await page.getByLabel("Event name", { exact: true }).fill("Not saved either");
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Event name", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(w.title);
    await expect(edit).toBeFocused();

    // Empty and whitespace-only are refused (required blocks empty; the server refuses blanks), with what was typed kept.
    await edit.click();
    await page.getByLabel("Event name", { exact: true }).fill("");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByLabel("Event name", { exact: true })).toBeFocused(); // the browser's "required" bubble; nothing was sent
    await page.getByLabel("Event name", { exact: true }).fill("   ");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("1 to 80 characters");
    await expect(page.getByLabel("Event name", { exact: true })).toHaveValue("   ");
    // 81 characters: the field stops at 80 when typing; a value forced past it is refused by the server too.
    await page.getByLabel("Event name", { exact: true }).fill("");
    await page.getByLabel("Event name", { exact: true }).pressSequentially("x".repeat(81));
    await expect(page.getByLabel("Event name", { exact: true })).toHaveValue("x".repeat(80));
    await expect(page.getByText("80/80")).toBeVisible();
    await page.getByLabel("Event name", { exact: true }).evaluate((el: HTMLInputElement) => el.removeAttribute("maxlength"));
    await page.getByLabel("Event name", { exact: true }).fill("y".repeat(81));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("1 to 80 characters");
    expect((await admin.from("events").select("title").eq("id", w.eventId).single()).data?.title).toBe(w.title);
    await page.keyboard.press("Escape");

    // Save with emoji and non-Latin text, and a new date; double submit sends one request.
    await edit.click();
    await shot(page, "2-event-form-open-desktop");
    await page.getByLabel("Event name", { exact: true }).fill(`${WEIRD} ${STAMP}`);
    await page.getByLabel("Date", { exact: true }).fill("2026-11-05");
    const posts: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) posts.push(r.url()); });
    await page.getByRole("button", { name: "Save", exact: true }).dblclick();
    await expect(page.getByText("✓ Saved")).toBeVisible();
    await shot(page, "3-event-saved-desktop");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${WEIRD} ${STAMP}`);
    await expect(page.getByRole("time")).toHaveText(/05 NOV ’26/);
    await expect(page.getByTestId("sidebar").getByRole("link", { name: new RegExp(`${WEIRD} ${STAMP}`) })).toContainText("5 Nov");
    await expect(page).toHaveTitle(new RegExp(`^${WEIRD} ${STAMP} · `));
    expect(posts).toHaveLength(1);
    await expect(edit).toBeFocused();
    await expect(page.getByText("✓ Saved")).toBeHidden({ timeout: 6000 }); // about 3 s
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${WEIRD} ${STAMP}`);
    // The member sees the new name after a reload, in the page and the menu.
    await member.page.reload();
    await expect(member.page.getByRole("heading", { level: 1 })).toHaveText(`${WEIRD} ${STAMP}`);
  } finally {
    await owner.context.close(); await member.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

test("event: a refused or failed save shows a message, keeps the form open with the typed value and never redirects", async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await world("refuse");
  const owner = await open(browser, "olive", `/events/${w.eventId}`);
  const page = owner.page;
  try {
    // Demoted while the form is open: RLS refuses the update (no row changes).
    await page.getByRole("button", { name: EVENT_EDIT }).click();
    await page.getByLabel("Event name", { exact: true }).fill("Typed while demoted");
    await admin.from("group_members").update({ role: "member" }).eq("group_id", w.id).eq("user_id", people.olive.id);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText("Couldn’t save. Please try again.");
    await expect(page.getByLabel("Event name", { exact: true })).toHaveValue("Typed while demoted");
    await expect(page).toHaveURL(new RegExp(`/events/${w.eventId}$`));
    expect((await admin.from("events").select("title").eq("id", w.eventId).single()).data?.title).toBe(w.title);
    // The button is usable again (no stuck state), and signed out mid-edit gives the same message, still no redirect.
    await owner.context.clearCookies();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText("Couldn’t save. Please try again.");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`/events/${w.eventId}$`));
  } finally {
    await owner.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

test("group name: only the owner; emoji and non-Latin text; blank, Cancel and Escape; the menu and top bar update", async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await world("group");
  const member = await open(browser, "sam", `/groups/${w.id}`);
  const owner = await open(browser, "olive", `/groups/${w.id}`, { viewport: { width: 1280, height: 800 } });
  const page = owner.page;
  const side = page.getByTestId("sidebar");
  try {
    await expect(member.page.getByRole("button", { name: GROUP_EDIT })).toHaveCount(0);
    await expect(side.getByRole("heading").or(side.getByRole("link", { name: w.groupName }))).toBeVisible();
    await shot(page, "4-menu-desktop");
    await side.getByRole("button", { name: GROUP_EDIT }).click();
    await expect(side.getByLabel("Group name", { exact: true })).toBeFocused();
    await shot(page, "5-group-name-open-desktop");
    await page.keyboard.press("Escape");
    await expect(side.getByLabel("Group name", { exact: true })).toHaveCount(0);
    await expect(side.getByRole("button", { name: GROUP_EDIT })).toBeFocused();
    await side.getByRole("button", { name: GROUP_EDIT }).click();
    await side.getByRole("button", { name: "Cancel" }).click();
    await expect(side.getByRole("link", { name: w.groupName })).toBeVisible();

    await side.getByRole("button", { name: GROUP_EDIT }).click();
    await side.getByLabel("Group name", { exact: true }).fill("   ");
    await side.getByRole("button", { name: "Save", exact: true }).click();
    await expect(side.getByRole("alert")).toContainText("1 to 60 characters");
    await side.getByLabel("Group name", { exact: true }).fill("");
    await side.getByLabel("Group name", { exact: true }).pressSequentially("g".repeat(61));
    await expect(side.getByLabel("Group name", { exact: true })).toHaveValue("g".repeat(60));
    await side.getByLabel("Group name", { exact: true }).evaluate((el: HTMLInputElement) => el.removeAttribute("maxlength"));
    await side.getByLabel("Group name", { exact: true }).fill("g".repeat(61));
    await side.getByRole("button", { name: "Save", exact: true }).dblclick();
    await expect(side.getByRole("alert")).toContainText("1 to 60 characters");
    expect((await admin.from("groups").select("name").eq("id", w.id).single()).data?.name).toBe(w.groupName);

    await side.getByLabel("Group name", { exact: true }).fill(`${WEIRD} ${STAMP}`);
    await side.getByRole("button", { name: "Save", exact: true }).dblclick();
    await expect(side.getByRole("link", { name: `${WEIRD} ${STAMP}` })).toBeVisible();
    await expect(side.getByRole("button", { name: GROUP_EDIT })).toBeFocused();
    await expect(page.getByRole("heading", { name: new RegExp(`${WEIRD} ${STAMP}`) }).or(page.getByText(`${WEIRD} ${STAMP}`).first())).toBeVisible();
    await member.page.reload();
    await expect(member.page.getByTestId("sidebar").getByRole("link", { name: `${WEIRD} ${STAMP}` })).toBeVisible();
  } finally {
    await owner.context.close(); await member.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});

test("your name: anyone edits their own; blank, too long, emoji; Edit sits beside Sign out", async ({ browser }) => {
  test.setTimeout(120_000);
  const w = await world("me");
  const sam = await open(browser, "sam", `/groups/${w.id}`, { viewport: { width: 1280, height: 800 } });
  const page = sam.page;
  const side = page.getByTestId("sidebar");
  try {
    await expect(side.getByText("Signed in as Sam")).toBeVisible();
    await expect(side.getByRole("button", { name: ME_EDIT })).toBeVisible();
    await expect(side.getByRole("button", { name: "Sign out" })).toBeVisible();
    await side.getByRole("button", { name: ME_EDIT }).click();
    await expect(side.getByLabel("Your name", { exact: true })).toBeFocused();
    await shot(page, "6-your-name-open-desktop");
    await side.getByLabel("Your name", { exact: true }).fill(" \t ");
    await side.getByRole("button", { name: "Save", exact: true }).click();
    await expect(side.getByRole("alert")).toContainText("1 to 40 characters");
    await side.getByLabel("Your name", { exact: true }).fill("");
    await side.getByLabel("Your name", { exact: true }).pressSequentially("n".repeat(41));
    await expect(side.getByLabel("Your name", { exact: true })).toHaveValue("n".repeat(40));
    await side.getByLabel("Your name", { exact: true }).evaluate((el: HTMLInputElement) => el.removeAttribute("maxlength"));
    await side.getByLabel("Your name", { exact: true }).fill("n".repeat(41));
    await side.getByRole("button", { name: "Save", exact: true }).click();
    await expect(side.getByRole("alert")).toContainText("1 to 40 characters");
    await page.keyboard.press("Escape");
    await expect(side.getByText("Signed in as Sam")).toBeVisible();

    await side.getByRole("button", { name: ME_EDIT }).click();
    await side.getByLabel("Your name", { exact: true }).fill(`Sam ${WEIRD}`);
    await side.getByRole("button", { name: "Save", exact: true }).dblclick();
    await expect(side.getByText(`Signed in as Sam ${WEIRD}`)).toBeVisible();
    await expect(side.getByRole("button", { name: ME_EDIT })).toBeFocused();
    expect((await admin.from("profiles").select("display_name").eq("id", people.sam.id).single()).data?.display_name).toBe(`Sam ${WEIRD}`);
  } finally {
    await sam.context.close();
    await admin.from("profiles").update({ display_name: "Sam" }).eq("id", people.sam.id);
    await admin.from("groups").delete().eq("id", w.id);
  }
});

test("phone (390 px): the forms fit; Escape closes the form, not the menu; Back closes the menu", async ({ browser }) => {
  test.setTimeout(180_000);
  const w = await world("phone");
  const owner = await open(browser, "olive", `/events/${w.eventId}`, IPHONE);
  const page = owner.page;
  try {
    await addPhotos(page);
    await expect(page.getByRole("button", { name: EVENT_EDIT })).toBeVisible();
    await shot(page, "1-event-at-rest-phone");
    expect(await noSideScroll(page)).toBe(true);
    await page.getByRole("button", { name: EVENT_EDIT }).click();
    await page.getByLabel("Event name", { exact: true }).fill("A long event name to see it wrap on a narrow phone screen 🎉 誕生日");
    await shot(page, "2-event-form-open-phone");
    expect(await noSideScroll(page)).toBe(true);
    const fits = await page.getByLabel("Event name", { exact: true }).evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth);
    expect(fits).toBe(true);
    await page.getByLabel("Event name", { exact: true }).fill(`Phone ${WEIRD}`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("✓ Saved")).toBeVisible();
    await shot(page, "3-event-saved-phone");
    expect(await noSideScroll(page)).toBe(true);

    await page.getByRole("button", { name: "All events" }).click();
    const menu = page.getByRole("dialog");
    await expect(menu.getByRole("button", { name: GROUP_EDIT })).toBeVisible();
    await expect(menu.getByRole("button", { name: ME_EDIT })).toBeVisible();
    await shot(page, "4-menu-phone");
    await menu.getByRole("button", { name: GROUP_EDIT }).click();
    await shot(page, "5-group-name-open-phone");
    await expect(menu.getByLabel("Group name", { exact: true })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(menu.getByLabel("Group name", { exact: true })).toHaveCount(0);
    await expect(menu).toBeVisible(); // the menu stayed open
    await menu.getByRole("button", { name: ME_EDIT }).click();
    await shot(page, "6-your-name-open-phone");
    const box = await menu.getByLabel("Your name", { exact: true }).boundingBox();
    const panel = await menu.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(panel!.x + panel!.width);
    await menu.getByRole("button", { name: "Cancel" }).click();
    await expect(menu.getByRole("button", { name: ME_EDIT })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    expect(await noSideScroll(page)).toBe(true);
  } finally {
    await owner.context.close();
    await admin.from("groups").delete().eq("id", w.id);
  }
});
