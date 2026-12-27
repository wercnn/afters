// Owner, 27 Dec: in the Google app on iOS a reload put the page 60 px down and the top bar out of reach. A reload
// near the top now starts at the very top; a reload far down a long page keeps its place.
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

async function longPage(page: import("@playwright/test").Page) {
  await page.goto("/signin");
  await page.evaluate(() => { document.body.style.minHeight = "4000px"; });
}

test("a reload a little way down starts at the top", async ({ page }) => {
  await longPage(page);
  // Pretend the browser restored the scroll 60 px down after the reload.
  await page.addInitScript(() => {
    history.scrollRestoration = "manual";
    addEventListener("DOMContentLoaded", () => { document.body.style.minHeight = "4000px"; scrollTo(0, 60); });
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator("html")).toHaveAttribute("data-reload-top", "60→0");
});

test("a reload far down a long page keeps its place, and a first visit is left alone", async ({ page }) => {
  await page.addInitScript(() => {
    history.scrollRestoration = "manual";
    addEventListener("DOMContentLoaded", () => { document.body.style.minHeight = "4000px"; scrollTo(0, 60); });
  });
  await page.goto("/signin");
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(60); // not a reload
  await page.evaluate(() => { addEventListener("pagehide", () => {}); });
  await page.addInitScript(() => { addEventListener("DOMContentLoaded", () => scrollTo(0, 900)); });
  await page.reload();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(900);
  await expect(page.locator("html")).not.toHaveAttribute("data-reload-top", /.*/);
});
