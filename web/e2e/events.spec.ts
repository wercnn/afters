import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("create an event, mark attendance, unmark, and see the event on the group page", async ({ page }) => {
  await signIn(page, `e2e-events-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Sam");
  await joinRegulars(page);
  await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();

  const title = `Pub night ${Date.now()}`;
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Date").fill("2026-12-20");
  await page.getByRole("button", { name: "Create event" }).click();

  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  // The camera-date stamp spells the month (1.8od); the long date stays for screen readers.
  await expect(page.locator("time span[aria-hidden]").first()).toHaveText("20 DEC ’26");
  await expect(page.locator("time .sr-only")).toHaveText("20 December 2026");
  // "Photos by" (1.8o) is the one row of people: nobody yet, so only Everyone.
  const attendees = page.getByRole("group", { name: "Photos by" });
  const nobody = attendees.getByRole("button", { name: /was there, no photos/ });
  await expect(nobody).toHaveCount(0);

  await expect(page.getByRole("button", { name: "+ I was there too" })).toBeVisible();
  await page.getByRole("button", { name: "+ I was there too" }).click();
  await expect(page.getByRole("button", { name: "I wasn't there" })).toBeVisible();
  await expect(nobody).toHaveAccessibleName("Sam was there, no photos"); // marked, no photos: a dashed square

  await page.getByRole("button", { name: "I wasn't there" }).click();
  await expect(page.getByRole("button", { name: "+ I was there too" })).toBeVisible();
  await expect(nobody).toHaveCount(0);

  // The shell has no group link; "New event" lands on the group page, whose sidebar lists the group's events.
  await page.getByRole("link", { name: "New event" }).click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}#new-event$/);
  await expect(page.getByRole("navigation", { name: "Events" }).getByRole("link", { name: new RegExp(`^${title} `) })).toBeVisible();
});

test("an invalid event title shows an error instead of creating the event", async ({ page }) => {
  await signIn(page, `e2e-events-bad-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Kit");
  await joinRegulars(page);
  await page.getByLabel("Title").fill("   ");
  await page.getByLabel("Date").fill("2026-12-20");
  // The input is `required`, but whitespace passes the browser check and must fail on the server.
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByText("Give the event a title")).toBeVisible();
});

test("an 81-character title is refused; emoji and non-Latin titles are accepted", async ({ page }) => {
  await signIn(page, `e2e-events-len-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Kit");
  await joinRegulars(page);
  await page.getByLabel("Date").fill("2026-12-20");
  // The input's maxLength would cut a typed title to 80, so remove it to reach the server check.
  await page.getByLabel("Title").evaluate((el) => el.removeAttribute("maxlength"));
  await page.getByLabel("Title").fill("t".repeat(81));
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByText("Give the event a title of 1 to 80 characters.")).toBeVisible();

  const title = `Soirée 🎉 誕生日 ${Date.now()}`;
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Date").fill("2026-12-20");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

test("an impossible event date shows an error instead of throwing", async ({ page }) => {
  await signIn(page, `e2e-events-date-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Kit");
  await joinRegulars(page);
  // The browser's date picker blocks bad values, so turn the input into a text box first.
  await page.getByLabel("Title").fill("Bad date night");
  await page.getByLabel("Date").evaluate((el: HTMLInputElement) => { el.type = "text"; el.value = "2026-13-45"; });
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByText("Pick a valid date.")).toBeVisible();
  // A real failed action: the banner clears from the URL but stays on screen; a reload shows none (1.8h).
  await expect(page).not.toHaveURL(/error=/);
  await expect(page.getByText("Pick a valid date.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
  await expect(page.getByText("Pick a valid date.")).toHaveCount(0);
});

test("double-clicking Create event makes exactly one event", async ({ page }) => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await signIn(page, `e2e-events-dbl-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Dot");
  await joinRegulars(page);
  const title = `Double night ${Date.now()}`;
  try {
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("Date").fill("2026-12-20");
    await page.getByRole("button", { name: "Create event" }).dblclick();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    const { data } = await admin.from("events").select("id").eq("title", title);
    expect(data).toHaveLength(1);
  } finally {
    await admin.from("events").delete().eq("title", title);
  }
});

test("double-clicking + I was there too makes exactly one attendance row; ?error=attendance shows a message", async ({ page }) => {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await signIn(page, `e2e-events-att-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Abe");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`Attend night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-20");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  try {
    // Slow the server action down so the pending state can be seen: the button must be disabled meanwhile.
    await page.route(/\/events\//, async (route) => {
      if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 1500));
      await route.continue().catch(() => {});
    });
    const here = page.getByRole("button", { name: "+ I was there too" });
    await here.click();
    await expect(here).toBeDisabled();
    await here.dblclick({ force: true, noWaitAfter: true }).catch(() => {});
    await expect(page.getByRole("button", { name: "I wasn't there" })).toBeVisible();
    await page.unroute(/\/events\//);
    const { data } = await admin.from("event_attendees").select("user_id").eq("event_id", eventId);
    expect(data).toHaveLength(1);

    // The action's own failure can't be forced from outside, so this opens the URL it redirects to.
    await page.goto(`/events/${eventId}?error=attendance`);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't update that just now. Please try again." })).toBeVisible();
    // The banner clears from the URL (other params and the path are kept); a reload shows none (1.8h).
    await expect(page).toHaveURL(new RegExp(`/events/${eventId}$`));
    await page.reload();
    await expect(page.getByRole("heading", { name: /./ }).first()).toBeVisible();
    await expect(page.getByText("Couldn't update that just now.")).toHaveCount(0);
  } finally {
    await admin.from("events").delete().eq("id", eventId);
  }
});

// 1.8h: an invalid id is a 404 (not the error page, which is for real read failures); the event banner clears from the URL.
test("a non-uuid event or group id is the 404 page, not the error page", async ({ page }) => {
  await signIn(page, `e2e-notuuid-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Una");
  await joinRegulars(page);
  for (const path of ["/events/not-a-uuid", "/groups/not-a-uuid"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "This page isn’t here" })).toBeVisible();
    await expect(page.getByText("Couldn’t load this page just now.")).toHaveCount(0);
  }
});
