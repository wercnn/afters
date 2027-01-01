// Sign out (1.8oa2, moved in 1.8yg): your name and email and a Sign out button in the "you" menu behind your initials (top right).
// A plain form POST to /api/signout, answered with a redirect: a full page load of /signin (this device only).
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { IPHONE, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function setup(page: Page, tag: string, name = "Nina") {
  await signIn(page, `e2e-signout-${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, name);
  await joinRegulars(page);
}

// Opens the "you" menu (your initials, top right) and returns its panel.
async function openYou(page: Page) {
  await page.getByRole("button", { name: "Your account" }).click();
  const panel = page.getByRole("dialog", { name: "Your account" });
  await expect(panel).toBeVisible();
  return panel;
}

async function eventUrl(page: Page) {
  await page.getByRole("navigation", { name: "Events" }).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url();
}

async function expectSignedOut(page: Page, event: string) {
  // The sign-in form itself is on screen (the old bug: the URL changed but the old page stayed).
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole("heading", { name: "What’s your email?" })).toBeVisible();
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  // Back from here goes to the page you signed out from: it must not come back, only sign-in.
  await page.goBack();
  await expect(page).toHaveURL(/\/signin\?next=/);
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Your account" })).toHaveCount(0);
  await page.goForward().catch(() => {});
  // The session is really gone: a private page sends you to sign in again ...
  await page.goto(event);
  await expect(page).toHaveURL(/\/signin\?next=/);
  // ... and neither Back nor a reload brings any group content back.
  await page.goBack();
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(/\/signin/);
  await expect(page.getByTestId("sidebar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Your account" })).toHaveCount(0);
}

// Count the POSTs to /api/signout, so a double click or tap can be shown to send one.
function countPosts(page: Page) {
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/signout") posts.push(r.url()); });
  return posts;
}

test("desktop: the you menu says who you are and Sign out ends the session (double click sends one request)", async ({ page }) => {
  await setup(page, "desk");
  const event = await eventUrl(page);
  const panel = await openYou(page);
  await expect(panel.getByText("Nina", { exact: true })).toBeVisible();
  await expect(panel.getByText(/^e2e-signout-desk-.*@example\.com$/)).toBeVisible();
  const posts = countPosts(page);
  await panel.getByRole("button", { name: "Sign out" }).dblclick();
  await expectSignedOut(page, event);
  expect(posts).toHaveLength(1);
});

test.describe("phone", () => {
  test.use({ ...IPHONE, isMobile: true });

  test("the you menu has Sign out on a phone too, and signing out from it leaves the sign-in page on screen", async ({ page }) => {
    await setup(page, "phone");
    const event = page.url();
    const menu = await openYou(page);
    await expect(menu.getByText("Nina", { exact: true })).toBeVisible();
    const posts = countPosts(page);
    const button = menu.getByRole("button", { name: "Sign out" });
    await button.tap();
    await button.tap({ timeout: 500 }).catch(() => {}); // a second tap (the page may already be gone)
    await expectSignedOut(page, event);
    expect(posts).toHaveLength(1);
  });
});

test("a name with emoji, quotes and non-Latin letters is shown as typed", async ({ page }) => {
  await setup(page, "odd", `Zoë "Ž" 山田 🎉`);
  const panel = await openYou(page);
  await expect(panel.getByText(`Zoë "Ž" 山田 🎉`, { exact: true })).toBeVisible();
});

test("a cross-site POST is refused (403) and the user stays signed in; GET is 405", async ({ page }) => {
  await setup(page, "csrf");
  const foreign = await page.request.post("/api/signout", { headers: { Origin: "https://evil.example" }, maxRedirects: 0 });
  expect(foreign.status()).toBe(403);
  const bare = await page.request.post("/api/signout", { maxRedirects: 0 }); // no Origin, no Sec-Fetch-Site
  expect(bare.status()).toBe(403);
  expect((await page.request.get("/api/signout")).status()).toBe(405);
  await page.reload();
  const panel = await openYou(page);
  await expect(panel.getByText("Nina", { exact: true })).toBeVisible();
});

// --- uploads still running: the first tap warns, the second signs out ---

const PUTS = "**/originals/**"; // the presigned PUT to storage
function png() {
  const crc32 = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([77, 50, 90]).flat())]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array(8).fill(row)))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("uploads in progress: the first Sign out tap warns, the second signs out", async ({ page }) => {
  await setup(page, "upl");
  await page.getByLabel("Title").fill(`Signout night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  const eventPage = page.url();
  try {
    await page.route(PUTS, () => {}); // the upload never finishes
    await page.getByLabel("Choose photos").setInputFiles({ name: "stall.png", mimeType: "image/png", buffer: png() });
    await expect(page.getByText(/going up/).first()).toBeVisible();
    const button = (await openYou(page)).getByRole("button", { name: /Sign out/ });
    await button.click();
    await expect(button).toHaveText("Uploads still running. Sign out anyway?");
    await expect(page).toHaveURL(eventPage);
    await button.click();
    await expect(page).toHaveURL(/\/signin$/);
    await expect(page.getByRole("heading", { name: "What’s your email?" })).toBeVisible();
  } finally {
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    await admin.from("events").delete().eq("id", eventId);
  }
});

test("the uploads warning goes back to Sign out after a few seconds", async ({ page }) => {
  await setup(page, "upl2");
  await page.getByLabel("Title").fill(`Signout night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const eventId = page.url().split("/").pop()!;
  try {
    await page.route(PUTS, () => {});
    await page.getByLabel("Choose photos").setInputFiles({ name: "stall.png", mimeType: "image/png", buffer: png() });
    await expect(page.getByText(/going up/).first()).toBeVisible();
    const button = (await openYou(page)).getByRole("button", { name: /Sign out/ });
    await button.click();
    await expect(button).toHaveText("Uploads still running. Sign out anyway?");
    await expect(button).toHaveText("Sign out", { timeout: 7000 });
    await expect(page.getByTestId("sidebar").first()).toBeVisible();
  } finally {
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    await admin.from("events").delete().eq("id", eventId);
  }
});
