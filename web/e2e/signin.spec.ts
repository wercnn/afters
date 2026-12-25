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
