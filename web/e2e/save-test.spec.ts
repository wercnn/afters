// 1.6l device test page: it makes test photos in the browser and reports what the share sheet did. The real check is
// on the owner's phones; this makes sure the page works and needs no sign-in.
import { expect, test } from "@playwright/test";

test("the save test page makes photos and reports the share result", async ({ page }) => {
  await page.addInitScript(() => {
    (navigator as unknown as { canShare: () => boolean }).canShare = () => true;
    (navigator as unknown as { share: () => Promise<void> }).share = async () => {};
  });
  await page.goto("/lab/save-test");
  await expect(page.getByRole("heading", { name: "Save to phone: test" })).toBeVisible();
  await page.getByRole("button", { name: "small (~0.3 MB)" }).click();
  await page.getByRole("button", { name: "1", exact: true }).click();
  await page.getByRole("button", { name: /^1\. Make 1 test photos$/ }).click();
  await expect(page.getByText(/made 1 × small/)).toBeVisible();
  await page.getByRole("button", { name: "2. Share / Save" }).click();
  await expect(page.getByText(/canShare\(1 files\): true/)).toBeVisible();
  await expect(page.getByText(/share: done/)).toBeVisible();
});
