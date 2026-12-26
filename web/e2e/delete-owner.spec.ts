import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { finishProfile, makeGroup, signIn, waitForCodeTemplate } from "./helpers";

test.beforeAll(waitForCodeTemplate);

// Minimal PNG encoder (solid colour, 8x8 RGB), as in zip.spec.ts.
function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(r: number, g: number, b: number) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([r, g, b]).flat())]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array(8).fill(row)))), chunk("IEND", Buffer.alloc(0)),
  ]);
}


const s3 = () => new S3Client({
  endpoint: process.env.S3_ENDPOINT!, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
});
async function exists(key: string) {
  try { await s3().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: key })); return true; } catch { return false; }
}

// Delete is for the uploader or a group owner (1.6ib, ADR-0013). Own group, own users, photos inserted directly
// with real objects in storage (no jobs, so the worker has nothing to claim).
test("a group owner can delete a member's photo; a plain member can't (UI and RLS); the uploader still can", async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await admin.storage.createBucket(process.env.S3_BUCKET!);
  const stamp = Date.now();
  const people = [["olive", "Olive"], ["sam", "Sam"], ["pat", "Pat"]].map(([k, name]) => ({ name, email: `e2e-own-${k}-${stamp}@example.com`, id: "" }));
  const [olive, sam, pat] = people;
  const group = await makeGroup(admin, `Owners ${stamp}`, [[`Owner night ${stamp}`, "2026-12-23", []]]);
  const eventId = group.eventIds[0];
  const eventUrl = `/events/${eventId}`;
  const contexts = await Promise.all(people.map(() => browser.newContext()));
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  try {
    for (const [i, p] of people.entries()) {
      await signIn(pages[i], p.email);
      await finishProfile(pages[i], p.name);
      await expect(pages[i].getByRole("button", { name: "That’s me" })).toBeHidden();
      const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: p.email });
      p.id = link!.user!.id;
    }
    await admin.from("group_members").insert([
      { group_id: group.id, user_id: olive.id, role: "owner" },
      { group_id: group.id, user_id: sam.id, role: "member" },
      { group_id: group.id, user_id: pat.id, role: "member" },
    ]);
    const bucket = process.env.S3_BUCKET!;
    const made: Record<string, { id: string; storage_key: string; thumb_key: string }> = {};
    for (const [name, owner, colour] of [["sams-one.png", sam, [200, 40, 40]], ["sams-two.png", sam, [40, 200, 40]], ["olives.png", olive, [40, 40, 200]]] as const) {
      const storage_key = `events/${eventId}/${name}`;
      const thumb_key = `events/${eventId}/thumbs/${name}`;
      for (const Key of [storage_key, thumb_key]) await s3().send(new PutObjectCommand({ Bucket: bucket, Key, Body: png(colour[0], colour[1], colour[2]), ContentType: "image/png" }));
      const { data, error } = await admin.from("photos").insert({
        event_id: eventId, uploader_id: owner.id, storage_key, thumb_key, sha256: `${eventId}-${name}`, status: "ready",
        original_filename: name, width: 8, height: 8,
      }).select("id").single();
      expect(error).toBeNull();
      made[name] = { id: data!.id, storage_key, thumb_key };
    }

    // A plain member sees the photo but no Delete, and RLS refuses a direct delete (0 rows).
    await pages[2].goto(eventUrl);
    await pages[2].getByRole("img", { name: "sams-one.png" }).click();
    await expect(pages[2].getByRole("link", { name: "Download original" })).toBeVisible();
    await expect(pages[2].getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: pat.email });
    const patDb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!);
    const { error: authError } = await patDb.auth.verifyOtp({ email: pat.email, token: link!.properties!.email_otp, type: "magiclink" });
    expect(authError).toBeNull();
    const { data: denied } = await patDb.from("photos").delete().eq("id", made["sams-one.png"].id).select("id");
    expect(denied ?? []).toHaveLength(0);
    expect((await admin.from("photos").select("id").eq("id", made["sams-one.png"].id)).data).toHaveLength(1);

    // The owner sees Delete on a member's photo, with the member's name in both steps; Keep it cancels.
    const op = pages[0];
    await op.goto(eventUrl);
    await op.getByRole("img", { name: "sams-one.png" }).click();
    await op.getByRole("button", { name: "Delete Sam’s photo" }).click();
    await expect(op.getByRole("button", { name: "Really delete Sam’s photo?" })).toBeVisible();
    await op.getByRole("button", { name: "Keep it" }).click();
    await expect(op.getByRole("button", { name: "Delete Sam’s photo" })).toBeVisible();
    await op.getByRole("button", { name: "Delete Sam’s photo" }).click();
    await op.getByRole("button", { name: "Really delete Sam’s photo?" }).click();
    await expect(op.getByRole("dialog")).toBeHidden();
    await expect(op.getByRole("img", { name: "sams-one.png" })).toBeHidden();
    expect((await admin.from("photos").select("id").eq("id", made["sams-one.png"].id)).data).toHaveLength(0);
    await expect.poll(() => exists(made["sams-one.png"].storage_key)).toBe(false);
    expect(await exists(made["sams-one.png"].thumb_key)).toBe(false);
    // Their own photo keeps the plain wording.
    await op.getByRole("img", { name: "olives.png" }).click();
    await expect(op.getByRole("button", { name: "Delete photo" })).toBeVisible();

    // A member of the group who is not an owner of it can't delete via the owner path, but the uploader can.
    const sp = pages[1];
    await sp.goto(eventUrl);
    await sp.getByRole("img", { name: "olives.png" }).click();
    await expect(sp.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await sp.getByRole("button", { name: "Close", exact: true }).click();
    await sp.getByRole("img", { name: "sams-two.png" }).click();
    await sp.getByRole("button", { name: "Delete photo" }).click();
    await sp.getByRole("button", { name: "Really delete?" }).click();
    await expect(sp.getByRole("dialog")).toBeHidden();
    await expect(sp.getByRole("img", { name: "sams-two.png" })).toBeHidden();
    expect((await admin.from("photos").select("id").eq("id", made["sams-two.png"].id)).data).toHaveLength(0);
    await expect.poll(() => exists(made["sams-two.png"].storage_key)).toBe(false);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    await admin.from("jobs").delete().eq("payload->>event_id", eventId);
    await admin.from("groups").delete().eq("id", group.id);
    for (const p of people) if (p.id) await admin.auth.admin.deleteUser(p.id);
    const listed = await s3().send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET!, Prefix: `events/${eventId}/` }));
    const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (Objects.length) await s3().send(new DeleteObjectsCommand({ Bucket: process.env.S3_BUCKET!, Delete: { Objects, Quiet: true } }));
  }
});
