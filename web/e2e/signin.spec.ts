import { expect, test, type Page } from "@playwright/test";

// Local Supabase sends auth emails to Mailpit (the CLI mail catcher), on the CLI's default port.
const MAILPIT = "http://127.0.0.1:54324";

async function latestCode(email: string, after: number): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await res.json()) as { messages: { ID: string; Created: string }[] };
    const fresh = messages.find((m) => Date.parse(m.Created) >= after);
    if (fresh) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json();
      const code = /\b(\d{6})\b/.exec(msg.Text)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no sign-in code for ${email}`);
}

// After `supabase start` / `db reset`, auth fetches the custom email template over HTTP and uses the default
// (link-only) template until it succeeds. Wait until a probe email shows the 6-digit-code template.
// At most 15 probes, so a slow start can't eat the local 100-emails/hour limit.
test.beforeAll(async () => {
  const apikey = process.env.SUPABASE_ANON_KEY!;
  for (let i = 0; i < 15; i++) {
    const email = `template-probe-${Date.now()}-${i}@example.com`;
    await fetch(`${process.env.SUPABASE_URL}/auth/v1/otp`, {
      method: "POST",
      headers: { apikey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, create_user: true }),
    });
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await res.json()) as { messages: { Subject: string }[] };
    if (messages[0]?.Subject === "Your sign-in code") return;
  }
  throw new Error("custom sign-in email template never loaded (or the local auth email rate limit was hit)");
});

async function signIn(page: Page, email: string, path = "/signin") {
  await page.goto(path);
  const sentAt = Date.now() - 1000;
  await page.getByLabel("Email").fill(email);
  // Supabase allows one code per email per max_frequency (1s locally); retry like a person would.
  await expect(async () => {
    await page.getByRole("button", { name: "Send me a code" }).click();
    await expect(page.getByLabel(/6-digit code/)).toBeVisible({ timeout: 2000 });
  }).toPass({ intervals: [1000], timeout: 10_000 });
  await page.getByLabel(/6-digit code/).fill(await latestCode(email, sentAt));
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("new user signs in with an emailed code, picks a name, and keeps the same profile next time", async ({ browser }) => {
  const email = `e2e-${Date.now()}@example.com`;

  const first = await browser.newContext();
  const page = await first.newPage();
  await signIn(page, email);
  await page.getByLabel("What should friends call you?").fill("Robin");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("status")).toHaveText("Signed in as Robin");
  await first.close();

  // Fresh browser, same email: no name prompt, same profile. The off-site `next` ("/\\evil.com") is ignored.
  const second = await browser.newContext();
  const page2 = await second.newPage();
  await signIn(page2, email, "/signin?next=/%5Cevil.com");
  await expect(page2.getByRole("status")).toHaveText("Signed in as Robin");
  expect(new URL(page2.url()).host).toBe("localhost:3000");
  await second.close();
});

test("invite link: sign in with a code, join, land on the group page; joining again is harmless", async ({ page }) => {
  const email = `e2e-join-${Date.now()}@example.com`;
  await page.goto("/join/seedinvite01");
  await expect(page.getByRole("heading", { name: "Join The Regulars" })).toBeVisible();
  await page.getByRole("link", { name: "Sign in to join" }).click();
  await expect(page).toHaveURL(/\/signin\?next=/);

  await signIn(page, email, page.url());
  await page.getByLabel("What should friends call you?").fill("Jo");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/join\/seedinvite01$/);
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/);
  await expect(page.getByRole("heading", { name: "The Regulars" })).toBeVisible();
  const members = page.getByRole("region", { name: "Members" });
  await expect(members).toContainText("Jo (you)");
  await expect(members).toContainText("Alex (owner)");

  // Following the invite again goes straight to the group.
  await page.goto("/join/seedinvite01");
  await expect(page).toHaveURL(/\/groups\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa$/);
});

test("an unknown invite code shows an error", async ({ page }) => {
  await page.goto("/join/not-a-real-code");
  await expect(page.getByText("This invite link doesn't work")).toBeVisible();
});

test("a non-member can't open a group page", async ({ page }) => {
  await signIn(page, `e2e-outsider-${Date.now()}@example.com`);
  await page.getByLabel("What should friends call you?").fill("Outsider");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("status")).toHaveText("Signed in as Outsider");
  await page.goto("/groups/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  await expect(page.getByRole("heading", { name: "The Regulars" })).toHaveCount(0);
  await expect(page.getByText("404")).toBeVisible();
});
