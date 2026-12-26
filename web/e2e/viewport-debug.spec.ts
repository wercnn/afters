// The temporary ?debug=viewport diagnostic (1.8m): shown only with the parameter, never otherwise.
import { expect, test } from "@playwright/test";

test("the viewport diagnostic shows only with ?debug=viewport", async ({ page }) => {
  await page.goto("/signin");
  await expect(page.getByText(/inset top\/bottom:/)).toHaveCount(0);
  await page.goto("/signin?debug=viewport");
  await expect(page.getByText(/inset top\/bottom:/)).toBeVisible();
  await expect(page.getByText(/scrollY: \d+/)).toBeVisible();
});
