import { expect, type Page } from "@playwright/test";

// Local Supabase sends auth emails to Mailpit (the CLI mail catcher), on the CLI's default port.
export const MAILPIT = "http://127.0.0.1:54324";

export async function latestCode(email: string, after: number): Promise<string> {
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
export async function waitForCodeTemplate() {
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
}

export async function signIn(page: Page, email: string, path = "/signin") {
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

// The "what should friends call you?" step shown to a new user after their first sign-in.
export async function finishProfile(page: Page, name: string) {
  await page.getByLabel("What should friends call you?").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
}
