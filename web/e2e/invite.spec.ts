// "Invite friends" in the sidebar and the phone menu (1.8k): copy on desktop, share sheet on phones, never leaves the page.
import { expect, test, type Page } from "@playwright/test";
import { expectVisible, finishProfile, joinRegulars, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

async function setup(page: Page, tag: string) {
  await signIn(page, `e2e-invite-${tag}-${Date.now()}@example.com`, "/signin?next=/join/seedinvite01");
  await finishProfile(page, "Ivy");
  await joinRegulars(page);
}

test("desktop: Invite friends copies the link, announces it, and stays on the page", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Even where navigator.share exists, desktop copies.
  await page.addInitScript(() => { (window as unknown as { __shared: unknown[] }).__shared = []; navigator.share = async (d) => { (window as unknown as { __shared: unknown[] }).__shared.push(d); }; });
  await setup(page, "desk");
  const url = page.url();
  const button = page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" });
  await button.click();
  await expect(page.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
  // The visible label says it too (1.8n), then goes back.
  await expectVisible(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" }));
  await expect(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" })).toHaveText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\/seedinvite01$/);
  expect(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length)).toBe(0);
  expect(page.url()).toBe(url);
  await expect(button).toHaveText("Invite friends", { timeout: 4000 });

  // Double click: still on the page, no stuck state.
  await button.dblclick();
  expect(page.url()).toBe(url);
  await expect(page.getByLabel("Invite link")).toHaveCount(0);
});

test("desktop: a refused clipboard shows the link to copy by hand", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } });
  });
  await setup(page, "deny");
  await page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click();
  await expect(page.getByTestId("sidebar").getByLabel("Invite link")).toHaveValue(/\/join\/seedinvite01$/);
  await expect(page.getByRole("status").filter({ hasText: "Couldn’t copy" }).first()).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  async function openMenu(page: Page) {
    await page.getByRole("button", { name: "All events" }).click();
    return page.getByRole("dialog");
  }

  test("share sheet gets the link; menu stays open and the page does not change", async ({ page }) => {
    await page.addInitScript(() => { (window as unknown as { __shared: unknown[] }).__shared = []; navigator.share = async (d) => { (window as unknown as { __shared: unknown[] }).__shared.push(d); }; });
    await setup(page, "share");
    const url = page.url();
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: { url: string }[] }).__shared.map((d) => d.url))).toEqual([expect.stringMatching(/\/join\/seedinvite01$/)]);
    await expect(menu).toBeVisible();
    expect(page.url()).toBe(url);
    // The sheet is the feedback: the label never says "Link copied".
    await expect(menu.getByRole("button", { name: "Invite friends" })).toHaveText("Invite friends");
    await page.waitForTimeout(300);
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveCount(0);
  });

  test("a share error falls back to copy", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => { navigator.share = async () => { throw new DOMException("no", "NotAllowedError"); }; });
    await setup(page, "fail");
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect(menu.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
    await expectVisible(menu.getByRole("button", { name: "Link copied" }));
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveText("Link copied");
    await expect(menu.getByRole("button", { name: "Invite friends" })).toHaveText("Invite friends", { timeout: 4000 });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\/seedinvite01$/);
  });

  test("cancelling the share sheet (AbortError) does nothing", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      (window as unknown as { __calls: number }).__calls = 0;
      navigator.share = async () => { (window as unknown as { __calls: number }).__calls++; throw new DOMException("cancel", "AbortError"); };
    });
    await setup(page, "abort");
    await page.evaluate(() => navigator.clipboard.writeText("untouched"));
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __calls: number }).__calls)).toBe(1);
    await expect(menu.getByRole("status").filter({ hasText: "Invite link copied" })).toHaveCount(0);
    await expect(menu.getByLabel("Invite link")).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("untouched");
  });

  test("no navigator.share: copies instead", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
    await setup(page, "noshare");
    const menu = await openMenu(page);
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect(menu.getByRole("status").filter({ hasText: "Invite link copied" })).toBeAttached();
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveText("Link copied");
    await expect(menu.getByRole("button", { name: "Invite friends" })).toHaveText("Invite friends", { timeout: 4000 });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/join\/seedinvite01$/);
  });
});

// 1.8o: the "digicam" cue and the white flash when the link is copied. AudioContext is stubbed to count sources started.
const stubAudio = () => {
  const w = window as unknown as { __cue: number; AudioContext: unknown };
  w.__cue = 0;
  const node = (): unknown => new Proxy(function () {}, {
    get: (_t, k) => (k === "start" ? () => { w.__cue++; } : k === "connect" ? () => node() : k === "getChannelData" ? () => new Float32Array(4096) : k === "gain" || k === "frequency" || k === "Q" ? { value: 0 } : undefined),
    set: () => true,
  });
  w.AudioContext = class {
    sampleRate = 8000; currentTime = 0; destination = node(); state = "running";
    createBuffer() { return node(); } createBufferSource() { return node(); } createGain() { return node(); }
    createBiquadFilter() { return node(); } createConvolver() { return node(); } resume() { return Promise.resolve(); }
  };
};
const cues = (page: Page) => page.evaluate(() => (window as unknown as { __cue: number }).__cue);

test("desktop: copying plays the cue and flashes the sidebar once", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(stubAudio);
  await setup(page, "cue");
  await page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click();
  await expect(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" })).toBeVisible();
  expect(await cues(page)).toBeGreaterThan(0);
  await expect(page.getByTestId("flash")).toBeAttached();
  await expect(page.getByTestId("flash")).toHaveCount(1);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("desktop: the sound still plays, but there is no flash", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(stubAudio);
    await setup(page, "cue-rm");
    await page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click();
    await expect(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" })).toBeVisible();
    await page.waitForTimeout(300);
    expect(await cues(page)).toBeGreaterThan(0);
    await expect(page.getByTestId("flash")).toHaveCount(0);
  });
});

test("desktop: a browser without audio copies in silence (no error)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => { (window as unknown as { AudioContext: unknown }).AudioContext = class { constructor() { throw new Error("no audio"); } }; });
  await setup(page, "cue-none");
  await page.getByTestId("sidebar").getByRole("button", { name: "Invite friends" }).click();
  await expect(page.getByTestId("sidebar").getByRole("button", { name: "Link copied" })).toBeVisible();
  // A throwing audio path never turns a good copy into the copy-by-hand field.
  await expect(page.getByLabel("Invite link")).toHaveCount(0);
});

test.describe("phone cue", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  // Owner, 27 Dec: phones open the share sheet and never copy, so the cue plays as the sheet opens (before, it waited
  // for a copy and phones never heard it). A failed share that copies instead doesn't play it a second time.
  test("the cue and flash play as the share sheet opens, once even when a failed share copies instead", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(stubAudio);
    await page.addInitScript(() => {
      const w = window as unknown as { __fail: boolean; __shares: number };
      w.__fail = false; w.__shares = 0;
      navigator.share = async () => { w.__shares++; if (w.__fail) throw new DOMException("no", "NotAllowedError"); };
    });
    await setup(page, "cue-share");
    await page.getByRole("button", { name: "All events" }).click();
    const menu = page.getByRole("dialog");
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shares: number }).__shares)).toBe(1);
    await expect(menu.getByTestId("flash")).toBeAttached();
    await page.waitForTimeout(300);
    const one = await cues(page);
    expect(one).toBeGreaterThan(0);
    await page.evaluate(() => { (window as unknown as { __fail: boolean }).__fail = true; });
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await expect(menu.getByRole("button", { name: "Link copied" })).toBeVisible();
    await page.waitForTimeout(300);
    expect(await cues(page)).toBe(one * 2);
  });

  test("cancelling the share sheet still played the cue once, and nothing else happens", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(stubAudio);
    await page.addInitScript(() => { navigator.share = async () => { throw new DOMException("cancel", "AbortError"); }; });
    await setup(page, "cue-cancel");
    await page.getByRole("button", { name: "All events" }).click();
    const menu = page.getByRole("dialog");
    await menu.getByRole("button", { name: "Invite friends" }).tap();
    await page.waitForTimeout(400);
    expect(await cues(page)).toBeGreaterThan(0);
    await expect(menu.getByRole("button", { name: "Link copied" })).toHaveCount(0);
    await expect(page.getByLabel("Invite link")).toHaveCount(0);
  });
});
