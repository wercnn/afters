// 1.8o screenshot-sweep fixes (batch A): sign-in messages in view, not-found pages, retry for a ready photo with
// no thumbnail, the new-event form keeping its input, and the selection bar on desktop.
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { IPHONE, expectVisible, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const SIZES = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];

// Fully inside the window, no scrolling needed.
async function inView(page: Page, el: Locator) {
  const box = await el.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);
}

// A member of a fresh group of their own, so the page they land on doesn't depend on other specs.
async function member(page: Page, name: string, events: [string, string, string[]][] = []) {
  const db = admin();
  const g = await makeGroup(db, `Sweep ${Date.now()}`, events);
  await signIn(page, `e2e-sweep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`, `/signin?next=/join/${g.code}`);
  await finishProfile(page, name);
  await page.getByRole("button", { name: /^Join / }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  return { db, ...g };
}

for (const size of SIZES) {
  test(`sign-in: errors, the new-code notice and the way back are in view at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/signin");
    await inView(page, page.getByRole("button", { name: "I already have a code" }));
    const email = `e2e-sweep-code-${Date.now()}@example.com`;
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "I already have a code" }).click();
    await page.getByLabel(/6-digit code/).fill("123456");
    await page.getByRole("button", { name: "Sign in" }).click();
    const alert = page.locator("main").getByRole("alert");
    await expect(alert).toContainText("That code didn’t work");
    await expectVisible(alert);
    await inView(page, page.getByRole("button", { name: "Use a different email" }));
    // The message sits under the code field, above Sign in.
    const a = (await alert.boundingBox())!, b = (await page.getByRole("button", { name: "Sign in" }).boundingBox())!;
    expect(a.y + a.height).toBeLessThanOrEqual(b.y);

    // "Send a new code": the notice is in view too (one code per second per email, so retry like a person).
    await expect(async () => {
      await page.getByRole("button", { name: "Send a new code" }).click();
      await expect(page.getByRole("status").filter({ hasText: `New code sent to ${email}` })).toBeVisible({ timeout: 2000 });
    }).toPass({ intervals: [1000], timeout: 15_000 });
    await inView(page, page.getByRole("status").filter({ hasText: "New code sent" }));
    await inView(page, page.getByRole("button", { name: "Use a different email" }));
  });
}

test("a deleted or wrong event or group link shows the app's own not-found page, and its button goes home", async ({ page }) => {
  const m = await member(page, "Nora");
  try {
    const nobody = "00000000-0000-4000-8000-000000000000";
    for (const path of ["/events/not-a-uuid", "/groups/not-a-uuid", `/events/${nobody}`, `/groups/${nobody}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "This page isn’t here" })).toBeVisible();
      await expect(page.getByText("It may have been deleted, or the link is wrong.")).toBeVisible();
      await expect(page.getByText("This page could not be found.")).toHaveCount(0);
      await page.getByRole("link", { name: "Go to my photos" }).click();
      await expect(page).not.toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { name: "This page isn’t here" })).toHaveCount(0);
    }
  } finally {
    await m.db.from("groups").delete().eq("id", m.id);
  }
});

for (const size of SIZES) {
  test(`a bad invite link has the same page layout and a button home at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/join/not-a-real-code");
    await expect(page.getByRole("heading", { name: "This invite link doesn’t work" })).toBeVisible();
    await expect(page.getByText("Ask a friend for a new one.")).toBeVisible();
    const link = page.getByRole("link", { name: "Go to my photos" });
    await inView(page, link);
    await link.click();
    await expect(page).toHaveURL(/\/signin/); // signed out: home is the sign-in page
  });
}

test("a ready photo with no thumbnail shows as Failed, and Retry sends it back to processing", async ({ page }) => {
  const m = await member(page, "Rhea", [["No thumb night", "2026-11-20", ["ready"]]]);
  try {
    const { data: photo } = await m.db.from("photos").select("id").eq("event_id", m.eventIds[0]).single();
    await page.goto(`/events/${m.eventIds[0]}`);
    await expect(page.getByText("Processing", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Failed", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Retry/ }).click();
    await expect.poll(async () => {
      const { data } = await m.db.from("jobs").select("id").eq("type", "process_photo").eq("payload->>photo_id", photo!.id);
      return data?.length;
    }, { timeout: 10_000 }).toBe(1);
    // The row left 'ready'. (The worker running beside the tests may already have moved it on from 'processing':
    // this row has no original in storage, so it can end up 'failed' again; never 'ready' without a thumbnail.)
    const { data: after } = await m.db.from("photos").select("status").eq("id", photo!.id).single();
    expect(["processing", "failed"]).toContain(after!.status);
  } finally {
    await m.db.from("jobs").delete().eq("payload->>photo_id", (await m.db.from("photos").select("id").eq("event_id", m.eventIds[0])).data?.[0]?.id ?? "");
    await m.db.from("groups").delete().eq("id", m.id);
  }
});

test("the new-event form keeps what was typed after a server error, and marks the field", async ({ page }) => {
  const m = await member(page, "Gil");
  try {
    await page.goto(`/groups/${m.id}`);
    const title = `Pub "quotes" 🍻 友達 ${Date.now() % 1000}`;
    await page.getByLabel("Title").fill(title);
    // The browser would stop an empty date; remove `required` to reach the server check.
    await page.getByLabel("Date").evaluate((el) => el.removeAttribute("required"));
    await page.getByRole("button", { name: "Create event" }).click();
    const alert = page.locator("main").getByRole("alert");
    await expect(alert).toHaveText("Pick a valid date.");
    await expect(page.getByLabel("Title")).toHaveValue(title);
    await expect(page.getByLabel("Date")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Title")).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Date")).toHaveAttribute("aria-describedby", (await alert.getAttribute("id"))!);
    // The message shows once: gone from the address bar, so a reload doesn't bring it back.
    await expect(page).not.toHaveURL(/error=/);
    await page.reload();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByLabel("Date")).not.toHaveAttribute("aria-invalid", "true");
  } finally {
    await m.db.from("groups").delete().eq("id", m.id);
  }
});

test.describe("a wide window on a phone-type device (an iPad held sideways); a computer has no Select bar", () => {
  test.use(IPHONE);
  test("on desktop the selection bar stays in the main column, so the sidebar's Invite friends is still usable", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const m = await member(page, "Sol", [["Select night", "2026-11-21", ["ready"]]]);
    try {
      await m.db.from("photos").update({ thumb_key: "x/thumb" }).eq("event_id", m.eventIds[0]);
      await page.goto(`/events/${m.eventIds[0]}`);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const bar = page.getByTestId("selection-bar");
      await expect(bar).toBeVisible();
      const side = (await page.getByTestId("sidebar").boundingBox())!;
      const box = (await bar.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(side.x + side.width);
      await page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click({ trial: true });
    } finally {
      await m.db.from("groups").delete().eq("id", m.id);
    }
  });
});
