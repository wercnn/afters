// Accessibility fixes (fix PR 8): invite-link copy fallback, the phone upload panel's focus, and the desktop upload
// panel staying clear of the Upload photos / Download photo buttons.
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { IPHONE, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function newEvent(page: Page, tag: string) {
  await signIn(page, `e2e-a11y-${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Ally");
  await joinRegulars(page);
  await page.getByLabel("Title").fill(`A11y night ${Date.now()}`);
  await page.getByLabel("Date").fill("2026-12-22");
  await page.getByRole("button", { name: "Create event" }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  return page.url().split("/").pop()!;
}
const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
// Videos are refused in the browser before any upload, so these rows need no storage and no worker.
const clips = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `clip-${i}.mp4`, mimeType: "video/mp4", buffer: Buffer.from("x") }));

test("Copy invite link: success is announced next to the button; a clipboard failure shows the link to copy by hand", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => ((window as unknown as { __clipboardFails?: boolean }).__clipboardFails ? Promise.reject(new Error("denied")) : Promise.resolve()) },
    });
  });
  await signIn(page, `e2e-a11y-copy-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Cleo");
  await joinRegulars(page);
  await page.goto("/groups/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/settings");

  const button = page.getByRole("button", { name: /Copy invite link|Copied/ });
  await button.click();
  await expect(button).toHaveText("Copied");
  await expect(page.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
  await expect(button.getByRole("status")).toHaveCount(0);   // the live region is not inside the button
  await expect(page.getByLabel("Invite link")).toHaveCount(0);

  await page.evaluate(() => { (window as unknown as { __clipboardFails: boolean }).__clipboardFails = true; });
  await expect(button).toHaveText("Copy invite link", { timeout: 5000 });
  await button.click();
  const field = page.getByLabel("Invite link");
  await expect(field).toHaveValue(/\/join\/seedinvite01$/);
  await expect(field).toHaveAttribute("readonly", "");
  await expect(page.getByRole("status").filter({ hasText: "Couldn’t copy" })).toBeVisible();
  expect(await field.evaluate((el: HTMLInputElement) => el.selectionStart === 0 && el.selectionEnd === el.value.length)).toBe(true);
});

test.describe("phone", () => {
  test.use(IPHONE);

  test("the upload panel gives focus back to Upload photos when it closes, by Close, Escape or Back", async ({ page }) => {
    const eventId = await newEvent(page, "phone");
    try {
      const upload = page.getByRole("button", { name: "Upload photos" });
      const dialog = page.getByRole("dialog", { name: "Uploads" });
      for (const how of ["Close", "Escape", "Back"]) {
        const chooser = page.waitForEvent("filechooser");
        await upload.click();
        await (await chooser).setFiles(clips(1));
        await expect(dialog).toBeVisible();
        if (how === "Close") await dialog.getByRole("button", { name: "Close" }).click();
        else if (how === "Escape") await page.keyboard.press("Escape");
        else await page.goBack();
        await expect(dialog).toBeHidden();
        await expect(upload).toBeFocused();
      }
    } finally {
      await admin().from("events").delete().eq("id", eventId);
    }
  });
});

test.describe("desktop 1280x800", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // Bug-bash bug 10: with a long list the panel (up to 80% of the height) used to sit on top of the header buttons.
  test("the open upload panel never covers Upload photos or Download photo", async ({ page }) => {
    const eventId = await newEvent(page, "desktop");
    try {
      // One ready photo row, so the download link exists (the row needs no file).
      const { error } = await admin().from("photos").insert({
        event_id: eventId, uploader_id: "11111111-1111-1111-1111-111111111111", storage_key: `x/${eventId}/0`, sha256: `a11y-${eventId}`, status: "ready",
      });
      expect(error).toBeNull();
      await page.reload();
      const panel = page.getByRole("region", { name: "Uploads" });
      // Retry until the page has hydrated and the picker's change handler is attached.
      await expect(async () => {
        await page.getByLabel("Choose photos").setInputFiles(clips(14));
        await expect(panel.getByRole("listitem")).toHaveCount(14, { timeout: 1500 });
      }).toPass({ timeout: 15_000 });

      const actions = page.getByTestId("event-actions");
      for (const [role, name] of [["button", "Upload photos"], ["link", "Download photo"]] as const) {
        const target = actions.getByRole(role, { name });
        await expect(target).toBeVisible();
        const covered = await target.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const points = [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2], [r.left + r.width / 2, r.top + r.height / 2]];
          return points.some(([x, y]) => { const top = document.elementFromPoint(x, y); return !top || !el.contains(top); });
        });
        expect(covered, `${name} is covered by the panel`).toBe(false);
      }
      // The panel stays in its corner and is still usable.
      const box = (await panel.boundingBox())!;
      expect(box.x + box.width).toBeGreaterThan(1200);
      expect(box.y + box.height).toBeGreaterThan(740);
      expect(box.height).toBeGreaterThanOrEqual(300);
      await actions.getByRole("button", { name: "Upload photos" }).click({ trial: true });
    } finally {
      await admin().from("events").delete().eq("id", eventId);
    }
  });
});
