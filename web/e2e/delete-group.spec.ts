// "Delete group" (task 1.8yhd, ADR-0022): owner only, the name typed, every event's storage and jobs cleaned up.
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { IPHONE, finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

const admin = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const Bucket = () => process.env.S3_BUCKET!;
const s3 = () => new S3Client({
  endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
});
async function keys(eventId: string) {
  const res = await s3().send(new ListObjectsV2Command({ Bucket: Bucket(), Prefix: `events/${eventId}/` }));
  return (res.Contents ?? []).map((o) => o.Key!);
}

// A fresh user in a group of their own (owner or member) with two events: 2 and 1 photo rows, one stored object each.
async function setup(page: Page, role: "owner" | "member") {
  const db = admin();
  await db.storage.createBucket(Bucket());
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const email = `e2e-grpdel-${role}-${stamp}@example.com`;
  await signIn(page, email);
  await finishProfile(page, role === "owner" ? "Olu" : "Mem");
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const name = `Crew “${stamp}” 🎉`;
  const group = await makeGroup(db, name, [["One", "2026-12-20", ["ready", "processing"]], ["Two", "2026-12-21", ["ready"]]]);
  await db.from("group_members").insert({ group_id: group.id, user_id: link!.user!.id, role });
  for (const e of group.eventIds) await s3().send(new PutObjectCommand({ Bucket: Bucket(), Key: `events/${e}/originals/a.jpg`, Body: "x" }));
  return { db, email, name, groupId: group.id, eventIds: group.eventIds, userId: link!.user!.id };
}
type S = Awaited<ReturnType<typeof setup>>;

async function cleanup(s: S) {
  for (const e of s.eventIds) {
    await s.db.from("jobs").delete().eq("type", "purge_event").eq("payload->>event_id", e);
    for (const k of await keys(e)) await s3().send(new DeleteObjectCommand({ Bucket: Bucket(), Key: k }));
  }
  await s.db.from("groups").delete().eq("id", s.groupId);
}

test("the owner deletes a group: wrong name refused, Keep cancels, the right name removes everything", async ({ page }) => {
  test.setTimeout(120_000);
  const s = await setup(page, "owner");
  try {
    await page.goto(`/groups/${s.groupId}/settings`);
    await page.getByRole("button", { name: "Delete group" }).click();
    const dialog = page.getByRole("region", { name: "Delete this group?" });
    await expect(dialog).toContainText(`This deletes “${s.name}” for everyone: 2 events and 3 photos. It can’t be undone.`);
    const field = dialog.getByLabel("Type the group name to confirm");
    await expect(field).toBeFocused();
    const submit = dialog.getByRole("button", { name: "Delete group" });
    await expect(submit).toBeDisabled();
    await field.fill(s.name.toLowerCase());
    await expect(submit).toBeDisabled();
    // A script bypassing the disabled button: the server refuses too.
    await dialog.locator("form").evaluate((f: HTMLFormElement) => f.requestSubmit());
    await expect(page.getByText("That name doesn’t match. Type the group name exactly to delete it.")).toBeVisible();
    expect((await s.db.from("groups").select("id").eq("id", s.groupId)).data).toHaveLength(1);
    expect(await keys(s.eventIds[0])).toHaveLength(1);

    await page.getByRole("button", { name: "Delete group" }).click();
    await page.getByRole("region", { name: "Delete this group?" }).getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByRole("button", { name: "Delete group" })).toBeFocused();

    await page.getByRole("button", { name: "Delete group" }).click();
    await page.getByLabel("Type the group name to confirm").fill(`  ${s.name} `);
    const before = Date.now();
    await page.getByRole("region", { name: "Delete this group?" }).getByRole("button", { name: "Delete group" }).dblclick();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("status").filter({ hasText: "Group deleted, with all its events and photos." })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Group deleted, with all its events and photos.")).toHaveCount(0);

    expect((await s.db.from("groups").select("id").eq("id", s.groupId)).data).toHaveLength(0);
    expect((await s.db.from("events").select("id").eq("group_id", s.groupId)).data).toHaveLength(0);
    for (const path of [`/groups/${s.groupId}/settings`, `/groups/${s.groupId}`, `/events/${s.eventIds[0]}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "This page isn’t here" })).toBeVisible();
    }
    for (const e of s.eventIds) {
      expect(await keys(e)).toEqual([]);
      const { data: purge } = await s.db.from("jobs").select("status, run_after").eq("type", "purge_event").eq("payload->>event_id", e);
      expect(purge).toHaveLength(1); // the double click sent one request
      const wait = new Date(purge![0].run_after).getTime() - before;
      expect(wait).toBeGreaterThan(14 * 60_000);
      expect(wait).toBeLessThan(16 * 60_000);
    }
  } finally {
    await cleanup(s);
  }
});

test("a member sees no Delete group, and a direct delete removes nothing", async ({ page }) => {
  const s = await setup(page, "member");
  try {
    await page.goto(`/groups/${s.groupId}/settings`);
    await expect(page.getByRole("heading", { name: "Group settings" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete group" })).toHaveCount(0);
    const { data: link } = await s.db.auth.admin.generateLink({ type: "magiclink", email: s.email });
    const user = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
    await user.auth.verifyOtp({ email: s.email, token: link!.properties!.email_otp, type: "magiclink" });
    const { data: denied } = await user.from("groups").delete().eq("id", s.groupId).select("id");
    expect(denied ?? []).toHaveLength(0);
    expect((await s.db.from("groups").select("id").eq("id", s.groupId)).data).toHaveLength(1);
  } finally {
    await cleanup(s);
  }
});

test("an owner demoted meanwhile gets a message and nothing is deleted", async ({ page }) => {
  const s = await setup(page, "owner");
  try {
    await page.goto(`/groups/${s.groupId}/settings`);
    await page.getByRole("button", { name: "Delete group" }).click();
    await page.getByLabel("Type the group name to confirm").fill(s.name);
    await s.db.from("group_members").update({ role: "member" }).eq("group_id", s.groupId).eq("user_id", s.userId);
    await page.getByRole("region", { name: "Delete this group?" }).getByRole("button", { name: "Delete group" }).click();
    await expect(page.getByText("Couldn’t delete the group. Only its owner can.")).toBeVisible();
    expect((await s.db.from("groups").select("id").eq("id", s.groupId)).data).toHaveLength(1);
    expect(await keys(s.eventIds[0])).toHaveLength(1);
  } finally {
    await cleanup(s);
  }
});

test("signed out goes to sign-in", async ({ page }) => {
  await page.goto("/groups/00000000-0000-0000-0000-000000000000/settings");
  await expect(page).toHaveURL(/\/signin/);
});

test.describe("on a phone", () => {
  test.use(IPHONE);
  test("the confirm panel fits at 390 px", async ({ page }) => {
    const s = await setup(page, "owner");
    try {
      await page.goto(`/groups/${s.groupId}/settings`);
      await page.getByRole("button", { name: "Delete group" }).click();
      const keep = page.getByRole("button", { name: "Keep it" });
      await expect(keep).toBeInViewport();
      const panel = await page.getByRole("region", { name: "Delete this group?" }).boundingBox();
      expect(panel!.x).toBeGreaterThanOrEqual(0);
      expect(panel!.x + panel!.width).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally {
      await cleanup(s);
    }
  });
});
