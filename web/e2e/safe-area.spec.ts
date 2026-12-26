// iOS 26 in-app browsers (e.g. the Google app) can put the top of the page under their own address bar
// (Apple feedback FB20169593). The likely fix: viewport-fit=cover plus the top safe area padded on body and on full-screen
// views. Playwright can't fake a safe-area inset, so this checks the wiring; the owner checks the real Google app.
import { expect, test } from "@playwright/test";

test("the page opts into safe areas and pads the top with them", async ({ page }) => {
  await page.goto("/signin");
  const content = await page.locator('meta[name="viewport"]').getAttribute("content");
  expect(content).toContain("viewport-fit=cover");
  // With no inset (desktop Chromium) the padding resolves to 0, so nothing moves outside iPhones.
  const pad = await page.evaluate(() => getComputedStyle(document.body).paddingTop);
  expect(pad).toBe("0px");
  // The rule itself uses the top safe-area inset.
  const usesInset = await page.evaluate(() => [...document.styleSheets].some((sh) => {
    try { return [...sh.cssRules].some((r) => r.cssText.includes("safe-area-inset-top")); } catch { return false; }
  }));
  expect(usesInset).toBe(true);
  const usesSides = await page.evaluate(() => [...document.styleSheets].some((sh) => {
    try { return [...sh.cssRules].some((r) => r.cssText.includes("safe-area-inset-left")); } catch { return false; }
  }));
  expect(usesSides).toBe(true);
});
