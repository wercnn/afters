import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { finishProfile, joinRegulars, MAILPIT, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

test("new user signs in with an emailed code, picks a name, and keeps the same profile next time", async ({ browser }) => {
  const email = `e2e-${Date.now()}-${test.info().repeatEachIndex}@example.com`;

  const first = await browser.newContext();
  const page = await first.newPage();
  await signIn(page, email);
  await finishProfile(page, "Robin");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Signed in as Robin", { exact: true })).toBeVisible();
  await first.close();

  // Fresh browser, same email: no name prompt, same profile. The off-site `next` ("/\\evil.com") is ignored.
  const second = await browser.newContext();
  const page2 = await second.newPage();
  await signIn(page2, email, "/signin?next=/%5Cevil.com");
  await expect(page2.getByLabel("Your name")).toHaveCount(0);
  await expect(page2.getByText("Signed in as Robin", { exact: true })).toBeVisible();
  expect(new URL(page2.url()).host).toBe("localhost:3000");
  expect(new URL(page2.url()).pathname).toBe("/");
  await second.close();
});

test("invite link: sign in with a code, come back to the invite, join; joining again is harmless", async ({ page }) => {
  const email = `e2e-join-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  await page.goto("/join/seedinvite01");
  await expect(page.getByRole("heading", { name: "Join The Regulars" })).toBeVisible();
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await expect(page).toHaveURL(/\/signin\?next=/);

  await signIn(page, email, page.url());
  await finishProfile(page, "Jo");

  await expect(page).toHaveURL(/\/join\/seedinvite01$/);
  await joinRegulars(page);
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/);
  await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
  await page.getByRole("link", { name: "Group settings" }).click();
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa\/settings$/);
  const members = page.getByRole("region", { name: "Members" });
  await expect(members).toContainText("Jo, that’s you");
  await expect(members).toContainText("Alex (owner)");

  // Following the invite again goes straight to the group.
  await page.goto("/join/seedinvite01");
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/);
});

test("an unknown invite code shows an error", async ({ page }) => {
  await page.goto("/join/not-a-real-code");
  await expect(page.getByText("This invite link doesn’t work")).toBeVisible();
});

test("a non-member can't open a group page", async ({ page }) => {
  await signIn(page, `e2e-outsider-${Date.now()}-${test.info().repeatEachIndex}@example.com`);
  await finishProfile(page, "Outsider");
  await expect(page.getByText("Signed in as Outsider", { exact: true })).toBeVisible();
  await page.goto("/groups/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  await expect(page.getByRole("heading", { name: "The Regulars" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "This page isn’t here" })).toBeVisible();
});

// "I already have a code": straight to the boxes without sending an email (stage 1 of the deploy has a
// 2-per-hour email limit; the owner gets the code from `make signin-code`, ADR-0020). The code is still checked.
async function adminCode(email: string) {
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.properties?.email_otp) throw new Error(`generateLink failed: ${error?.message}`);
  return data.properties.email_otp;
}
async function mailsTo(email: string) {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
  return ((await res.json()) as { messages: unknown[] }).messages.length;
}

test("I already have a code: no email is sent, a valid code signs in, a wrong one doesn't", async ({ page }) => {
  const email = `e2e-havecode-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  // Count send-code requests directly: Mailpit receives mail asynchronously, so "0 mails" alone proves little.
  let sends = 0;
  page.on("request", (r) => { if (r.url().includes("/auth/v1/otp")) sends++; });
  await page.goto("/signin");
  // Empty email: the browser's own check stops it, and the boxes don't open.
  await page.getByRole("button", { name: "I already have a code" }).click();
  await expect(page.getByLabel(/6-digit code/)).toHaveCount(0);

  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "I already have a code" }).click();
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
  await expect(page.getByText(`Type the 6-digit code for ${email}.`)).toBeVisible();

  const code = await adminCode(email);
  const wrong = code === "000000" ? "111111" : "000000";
  await page.getByLabel(/6-digit code/).fill(wrong);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveCount(0);

  await page.getByLabel(/6-digit code/).fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await finishProfile(page, "Cody");
  await expect(page.getByText("Signed in as Cody", { exact: true })).toBeVisible();
  expect(sends).toBe(0); // the page never asked Supabase to send a code
  expect(await mailsTo(email)).toBe(0);
});

test("I already have a code works right after an email rate-limit error", async ({ page }) => {
  const email = `e2e-ratelimit-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  // Make Supabase's send-code endpoint answer like the hosted built-in email does when its limit is hit.
  let sends = 0;
  await page.route("**/auth/v1/otp**", (route) => { sends++; return route.fulfill({
    status: 429, contentType: "application/json",
    body: JSON.stringify({ code: 429, error_code: "over_email_send_rate_limit", msg: "email rate limit exceeded" }),
  }); });
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Too many codes were sent. Wait a few minutes, or use “I already have a code”.");
  await expect(page.getByLabel(/6-digit code/)).toHaveCount(0);

  await page.getByRole("button", { name: "I already have a code" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0); // the old error is cleared
  await page.getByLabel(/6-digit code/).fill(await adminCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await finishProfile(page, "Rae");
  await expect(page.getByText("Signed in as Rae", { exact: true })).toBeVisible();
  expect(sends).toBe(1); // only the "Send me a code" tap; "I already have a code" sent nothing
});

test("a wrong code shows a plain message and keeps the code step", async ({ page }) => {
  const email = `e2e-wrongcode-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel(/6-digit code/).fill("000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("That code didn’t work. Check it, or send a new code.");
  await expect(page.getByLabel(/6-digit code/)).toBeVisible();
});

test("a failed profile read right after a good code shows the name step, not a stuck code step (gap 8)", async ({ page }) => {
  const email = `e2e-profilefail-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "I already have a code" }).click();
  // The first profile read after verifying fails; later ones (saving the name) go through.
  let failed = false;
  await page.route("**/rest/v1/profiles**", (route) => {
    if (!failed && route.request().method() === "GET") { failed = true; return route.fulfill({ status: 500, body: "{}" }); }
    return route.continue();
  });
  await page.getByLabel(/6-digit code/).fill(await adminCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Your name")).toBeVisible();
  expect(failed).toBe(true);
  await finishProfile(page, "Pia");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Signed in as Pia", { exact: true })).toBeVisible();
});

test("a sign-in that expired at the name step goes back to the email step and says so (gap 9)", async ({ page }) => {
  const email = `e2e-expired-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "I already have a code" }).click();
  await page.getByLabel(/6-digit code/).fill(await adminCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Your name")).toBeVisible();
  // The session disappears (signed out elsewhere, cookies cleared) before the name is saved.
  await page.context().clearCookies();
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) localStorage.removeItem(k); });
  await page.getByLabel("Your name").fill("Ezra");
  await page.getByRole("button", { name: "That’s me" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Your sign-in expired. Enter your email again.");
  await expect(page.getByLabel("Email")).toBeVisible();
});

// Audit row 10: "Send a new code" says it worked. The send-code endpoint is stubbed, so no email goes out.
test("Send a new code says so, with the email, and the message goes away on the next action", async ({ page }) => {
  const email = `e2e-resend-${Date.now()}-${test.info().repeatEachIndex}@example.com`;
  let sends = 0;
  await page.route("**/auth/v1/otp**", (route) => { sends++; return route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("");   // nothing claimed after the first send

  await page.getByRole("button", { name: "Send a new code" }).click();
  await expect(page.getByRole("status")).toHaveText(`New code sent to ${email}`);
  expect(sends).toBe(2);

  // A failed resend replaces it with the error (no "sent" message next to "too many codes").
  await page.unroute("**/auth/v1/otp**");
  await page.route("**/auth/v1/otp**", (route) => route.fulfill({
    status: 429, contentType: "application/json",
    body: JSON.stringify({ code: 429, error_code: "over_email_send_rate_limit", msg: "email rate limit exceeded" }),
  }));
  await page.getByRole("button", { name: "Send a new code" }).click();
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("");
});

// Bug-bash bug 7: after "I already have a code" (and after "Send me a code"), the code box has focus.
test("the code box is focused when the code step opens, so typed digits go in", async ({ page }) => {
  await page.route("**/auth/v1/otp**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.goto("/signin");
  await page.getByLabel("Email").fill(`e2e-focus-${Date.now()}-${test.info().repeatEachIndex}@example.com`);
  await page.getByRole("button", { name: "I already have a code" }).click();
  await expect(page.getByLabel(/6-digit code/)).toBeFocused();
  await page.keyboard.type("123456");
  await expect(page.getByLabel(/6-digit code/)).toHaveValue("123456");

  await page.getByRole("button", { name: "Use a different email" }).click();
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByLabel(/6-digit code/)).toBeFocused();
});
