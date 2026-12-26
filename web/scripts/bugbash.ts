// Bug-bash helper (docs/bug-bash.md). Run it only through the Makefile (it loads .env.production without printing it):
//   make bugbash-setup          make two throwaway accounts and a throwaway group, print the invite link
//   make bugbash-code WHO=a|b   print a fresh 6-digit sign-in code for bugbash-a / bugbash-b (no email is sent)
//   make bugbash-cleanup        delete the throwaway group (events/photos cascade), its storage objects, and both accounts
// Touches ONLY bugbash-a@example.com, bugbash-b@example.com and the group "Bug bash (throwaway)" they own.
// Never sends email. Prints no keys and no links except the invite link.
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createClient } from "@supabase/supabase-js";

process.loadEnvFile(new URL("../../.env.production", import.meta.url).pathname);
// make exports the local .env; with_prod_env.py strips it, and this guard catches a run that bypassed the Makefile.
if (/127\.0\.0\.1|localhost/.test(process.env.SUPABASE_URL ?? "")) {
  console.error("SUPABASE_URL points at local Supabase; run this through `make bugbash-setup`, `bugbash-code` or `bugbash-cleanup`.");
  process.exit(2);
}
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const SITE = process.env.PUBLIC_APP_URL!.split(",")[0].trim().replace(/\/$/, "");
const EMAILS = { a: "bugbash-a@example.com", b: "bugbash-b@example.com" } as const;
const GROUP = "Bug bash (throwaway)";

async function userId(email: string) {
  for (let page = 1; page <= 50; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const u = data.users.find((x) => x.email === email);
    if (u) return u.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "setup") {
  const ids: string[] = [];
  for (const [who, email] of Object.entries(EMAILS)) {
    let id = await userId(email);
    if (!id) {
      const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
      if (error) throw new Error(`create ${who}: ${error.message}`);
      id = data.user.id;
    }
    ids.push(id);
  }
  const { data: existing } = await admin.from("groups").select("id, invite_code").eq("name", GROUP).eq("created_by", ids[0]).maybeSingle();
  let group = existing;
  if (!group) {
    const { data, error } = await admin.from("groups").insert({ name: GROUP, created_by: ids[0] }).select("id, invite_code").single();
    if (error) throw new Error(`group: ${error.message}`);
    group = data;
    await admin.from("group_members").insert({ group_id: group.id, user_id: ids[0], role: "owner" });
  }
  console.log(`site: ${SITE}`);
  console.log(`invite link: ${SITE}/join/${group!.invite_code}`);
  console.log(`accounts: ${EMAILS.a} (group owner, already in the group), ${EMAILS.b} (not in the group yet; join with the link)`);
} else if (cmd === "code") {
  const email = EMAILS[arg as "a" | "b"];
  if (!email) throw new Error("usage: code a|b");
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data.properties?.email_otp) throw new Error(`code: ${error?.message}`);
  console.log(data.properties.email_otp);
} else if (cmd === "cleanup") {
  const a = await userId(EMAILS.a);
  const { data: groups } = a ? await admin.from("groups").select("id").eq("name", GROUP).eq("created_by", a) : { data: [] };
  const s3 = new S3Client({ endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION || "auto", forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! } });
  let objects = 0;
  for (const g of groups ?? []) {
    const { data: events } = await admin.from("events").select("id").eq("group_id", g.id);
    for (const e of events ?? []) {
      const listed = await s3.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET!, Prefix: `events/${e.id}/` }));
      const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (Objects.length) { await s3.send(new DeleteObjectsCommand({ Bucket: process.env.S3_BUCKET!, Delete: { Objects, Quiet: true } })); objects += Objects.length; }
      const { data: photos } = await admin.from("photos").select("id").eq("event_id", e.id);
      const ids = (photos ?? []).map((p) => p.id);
      if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
      await admin.from("jobs").delete().eq("payload->>event_id", e.id);
    }
    await admin.from("groups").delete().eq("id", g.id);
  }
  for (const email of Object.values(EMAILS)) { const id = await userId(email); if (id) await admin.auth.admin.deleteUser(id); }
  console.log(`cleaned: ${groups?.length ?? 0} group(s), ${objects} storage object(s), both bug-bash accounts`);
} else {
  console.log("usage: setup | code a|b | cleanup (use the make bugbash-* targets)");
}
