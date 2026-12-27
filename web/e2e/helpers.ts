import { expect, type Locator, type Page } from "@playwright/test";

// Local Supabase sends auth emails to Mailpit (the CLI mail catcher), on the CLI's default port.
export const MAILPIT = "http://127.0.0.1:54324";

// The newest code mailed to exactly this address since `after`. Mailpit's `to:` search matches loosely, so the
// recipient is checked again here; tests that sign in at the same time never read each other's mail.
export async function latestCode(email: string, after: number): Promise<string> {
  const want = email.toLowerCase();
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}&limit=50`);
    const { messages } = (await res.json()) as {
      messages: { ID: string; Created: string; To: { Address: string }[] }[];
    };
    const mine = messages
      .filter((m) => Date.parse(m.Created) >= after && m.To.length === 1 && m.To[0].Address.toLowerCase() === want)
      .sort((x, y) => Date.parse(y.Created) - Date.parse(x.Created));
    for (const m of mine) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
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
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "That’s me" }).click();
}

// The seeded group, which other specs use at the same time. After Join, the app opens the group's newest event
// with photos (1.8i), so which page you land on depends on what other specs have uploaded. Join, then go to the
// group page explicitly.
export const SEED_GROUP_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
export async function joinRegulars(page: Page) {
  await page.getByRole("button", { name: "Join The Regulars" }).click();
  await page.waitForURL(/\/(groups|events)\/[0-9a-f-]{36}$/);
  if (!page.url().includes("/groups/")) await page.goto(`/groups/${SEED_GROUP_ID}`);
}

// A group of your own for one test, so its landing page doesn't depend on what other specs upload. `events` are
// [title, date, photo statuses]; each photo is a bare row (the landing rule only looks at rows).
export async function makeGroup(
  db: import("@supabase/supabase-js").SupabaseClient, name: string, events: [string, string, string[]][] = [],
) {
  const code = `inv${Math.random().toString(36).slice(2, 12)}`;
  const creator = "11111111-1111-1111-1111-111111111111";
  const { data: group, error } = await db.from("groups").insert({ name, invite_code: code, created_by: creator }).select("id").single();
  if (error) throw new Error(error.message);
  const ids: string[] = [];
  for (const [title, date, statuses] of events) {
    const { data: ev } = await db.from("events").insert({ group_id: group.id, title, date, created_by: creator }).select("id").single();
    ids.push(ev!.id);
    for (const [i, status] of statuses.entries()) {
      await db.from("photos").insert({ event_id: ev!.id, uploader_id: creator, storage_key: `x/${ev!.id}/${i}`, sha256: `${ev!.id}-${i}`, status });
    }
  }
  return { id: group.id as string, code, eventIds: ids };
}

// Feedback a person must see: the element is inside the viewport AND nothing else is drawn on top of it
// (the element at its centre is the locator itself or something inside it).
export async function expectVisible(locator: Locator) {
  await expect(locator).toBeVisible();
  await expect(locator).toBeInViewport({ ratio: 1 });
  const covered = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || !el.contains(hit);
  });
  expect(covered, "another element covers the centre of this one").toBe(false);
}

// Device identities for phone tests (1.8w): saving follows the device, not the width, so a phone test must look like
// a phone, not a desktop Chrome at phone width (which is a narrow laptop window, and gets the computer download).
export const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
export const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
export const IPHONE = { viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA, hasTouch: true };
export const ANDROID = { viewport: { width: 390, height: 844 }, userAgent: ANDROID_UA, hasTouch: true };
