// "Delete event" (task 1.6j, ADR-0022): owners only, the name typed, and the event's storage and jobs cleaned up.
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

// A fresh user in a group of their own, as owner or member, with one event holding 2 photo rows, their storage
// objects, a zip, and a queued job of each kind.
async function setup(page: Page, role: "owner" | "member", title: string) {
  const db = admin();
  await db.storage.createBucket(Bucket());
  const email = `e2e-evdel-${role}-${Date.now()}@example.com`;
  await signIn(page, email);
  await finishProfile(page, role === "owner" ? "Olu" : "Mem");
  const { data: link } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const userId = link!.user!.id;
  const group = await makeGroup(db, `Delete group ${Date.now()}`, [[title, "2026-12-20", ["ready", "processing"]]]);
  await db.from("group_members").insert({ group_id: group.id, user_id: userId, role });
  const eventId = group.eventIds[0];
  const { data: photos } = await db.from("photos").select("id").eq("event_id", eventId);
  for (const k of ["originals/a.jpg", "thumbs/a.webp", "zips/1.zip", "zips/selections/2.zip"]) {
    await s3().send(new PutObjectCommand({ Bucket: Bucket(), Key: `events/${eventId}/${k}`, Body: "x" }));
  }
  // Due in an hour, so the worker running beside the tests leaves them queued for the delete to cancel.
  const later = new Date(Date.now() + 60 * 60_000).toISOString();
  const { data: jobs } = await db.from("jobs").insert([
    { type: "build_zip", payload: { event_id: eventId }, run_after: later },
    { type: "process_photo", payload: { photo_id: photos![0].id }, run_after: later },
  ]).select("id");
  return { db, email, userId, groupId: group.id, eventId, photoIds: photos!.map((p) => p.id as string), jobIds: jobs!.map((j) => j.id as number) };
}

async function cleanup(db: ReturnType<typeof admin>, s: { groupId: string; eventId: string; jobIds: number[] }) {
  await db.from("jobs").delete().in("id", s.jobIds);
  await db.from("jobs").delete().eq("type", "purge_event").eq("payload->>event_id", s.eventId);
  await db.from("groups").delete().eq("id", s.groupId);
  for (const k of await keys(s.eventId)) await s3().send(new DeleteObjectCommand({ Bucket: Bucket(), Key: k }));
}

test("an owner deletes an event: name typed, storage cleared, jobs cancelled, purge queued", async ({ page }) => {
  test.setTimeout(120_000);
  const title = `Soirée 🎉 "x" ${Date.now()}`;
  const s = await setup(page, "owner", title);
  try {
    await page.goto(`/events/${s.eventId}`);
    await page.getByRole("button", { name: "Delete event" }).click();
    const dialog = page.getByRole("region", { name: "Delete this event?" });
    await expect(dialog).toContainText("All 2 photos go with it");
    const field = dialog.getByLabel("Type the event name to confirm");
    await expect(field).toBeFocused();
    const submit = dialog.getByRole("button", { name: "Delete event" });
    await expect(submit).toBeDisabled();
    await field.fill(title.toLowerCase());
    await expect(submit).toBeDisabled();

    // "Keep it" closes and puts focus back; nothing changed.
    await dialog.getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByRole("button", { name: "Delete event" })).toBeFocused();

    await page.getByRole("button", { name: "Delete event" }).click();
    await page.getByLabel("Type the event name to confirm").fill(`  ${title} `);
    const before = Date.now();
    await page.getByRole("region", { name: "Delete this event?" }).getByRole("button", { name: "Delete event" }).dblclick();
    await expect(page).toHaveURL(new RegExp(`/groups/${s.groupId}$`));
    await expect(page.getByRole("heading", { name: "What was the first night out?" })).toBeVisible();
    // Visible confirmation, once: the ?done= param is removed, so a reload doesn't show it again.
    await expect(page.getByRole("status").filter({ hasText: "Event deleted, with all its photos." })).toBeVisible();
    // It reads as a page message: above the new-event form, not inside it.
    const banner = await page.getByRole("status").filter({ hasText: "Event deleted, with all its photos." }).boundingBox();
    const titleField = await page.getByLabel("Title").boundingBox();
    expect(banner!.y + banner!.height).toBeLessThanOrEqual(titleField!.y);
    await expect(page.locator("form#new-event").getByText("Event deleted, with all its photos.")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Event deleted, with all its photos.")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Events" }).first()).not.toContainText(title);

    expect((await s.db.from("events").select("id").eq("id", s.eventId)).data).toHaveLength(0);
    expect((await s.db.from("photos").select("id").eq("event_id", s.eventId)).data).toHaveLength(0);
    expect(await keys(s.eventId)).toEqual([]);
    const { data: cancelled } = await s.db.from("jobs").select("status, error").in("id", s.jobIds);
    expect(cancelled).toEqual([{ status: "failed", error: "event deleted" }, { status: "failed", error: "event deleted" }]);
    const { data: purge } = await s.db.from("jobs").select("status, run_after, payload").eq("type", "purge_event").eq("payload->>event_id", s.eventId);
    expect(purge).toHaveLength(1); // the double click sent one request
    expect(purge![0].status).toBe("queued");
    expect([...purge![0].payload.photo_ids].sort()).toEqual([...s.photoIds].sort());
    const wait = new Date(purge![0].run_after).getTime() - before;
    expect(wait).toBeGreaterThan(14 * 60_000);
    expect(wait).toBeLessThan(16 * 60_000);
  } finally {
    await cleanup(s.db, s);
  }
});

test("a wrong name is refused by the server too", async ({ page }) => {
  const title = `Pub night ${Date.now()}`;
  const s = await setup(page, "owner", title);
  try {
    await page.goto(`/events/${s.eventId}`);
    await page.getByRole("button", { name: "Delete event" }).click();
    await page.getByLabel("Type the event name to confirm").fill("Pub night");
    // Bypass the disabled button, as a script would.
    await page.getByRole("region", { name: "Delete this event?" }).locator("form").evaluate((f: HTMLFormElement) => f.requestSubmit());
    await expect(page.getByText("That name doesn’t match. Type the event name exactly to delete it.")).toBeVisible();
    expect((await s.db.from("events").select("id").eq("id", s.eventId)).data).toHaveLength(1);
    expect(await keys(s.eventId)).toHaveLength(4);
  } finally {
    await cleanup(s.db, s);
  }
});

test("a member sees no Delete event, and the database refuses a direct delete", async ({ page }) => {
  const title = `Members night ${Date.now()}`;
  const s = await setup(page, "member", title);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/events/${s.eventId}`);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete event" })).toHaveCount(0);
    const { data: link } = await s.db.auth.admin.generateLink({ type: "magiclink", email: s.email });
    const user = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
    await user.auth.verifyOtp({ email: s.email, token: link!.properties!.email_otp, type: "magiclink" });
    const { data: denied } = await user.from("events").delete().eq("id", s.eventId).select("id");
    expect(denied ?? []).toHaveLength(0);
    expect((await s.db.from("events").select("id").eq("id", s.eventId)).data).toHaveLength(1);
  } finally {
    await cleanup(s.db, s);
  }
});

// A phone, by device (1.8w, ADR-0024): a computer's action bar is in the page header instead of fixed at the bottom.
test.describe("on a phone", () => {
  test.use(IPHONE);
  test("on a phone the owner's Delete event isn't hidden under the bottom bar", async ({ page }) => {
    const s = await setup(page, "owner", `Phone night ${Date.now()}`);
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/events/${s.eventId}`);
      const button = page.getByRole("button", { name: "Delete event" });
      await button.scrollIntoViewIfNeeded();
      const bar = await page.getByTestId("event-actions").boundingBox();
      const box = await button.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y);
      // Opened, the panel's own buttons are in view above the bar, not under it.
      await button.click();
      const keep = page.getByRole("button", { name: "Keep it" });
      await expect(keep).toBeInViewport();
      const keepBox = await keep.boundingBox();
      expect(keepBox!.y + keepBox!.height).toBeLessThanOrEqual(bar!.y);
    } finally {
      await cleanup(s.db, s);
    }
  });
});
