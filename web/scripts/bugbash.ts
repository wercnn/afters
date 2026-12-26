// Bug-bash helper (docs/bug-bash.md). Run it only through the Makefile (it loads .env.production without printing it):
//   make bugbash-setup          make two throwaway accounts and a throwaway group, print the invite link
//   make bugbash-code WHO=a|b   print a fresh 6-digit sign-in code for bugbash-a / bugbash-b (no email is sent)
//   make bugbash-cleanup        delete the throwaway group (events/photos cascade), its storage objects, and both accounts
// Touches ONLY bugbash-a@example.com, bugbash-b@example.com and the group "Bug bash (throwaway)" they own.
// Never sends email. Prints no keys and no links except the invite link.
import { DeleteObjectsCommand, ListObjectsV2Command, type ListObjectsV2CommandOutput, S3Client } from "@aws-sdk/client-s3";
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
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`could not list users: ${error.message}`);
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
  }
  // Also on a re-run: repairs a missing owner membership (a duplicate is ignored).
  const { error: memberError } = await admin.from("group_members")
    .upsert({ group_id: group!.id, user_id: ids[0], role: "owner" }, { onConflict: "group_id,user_id", ignoreDuplicates: true });
  if (memberError) throw new Error(`owner membership: ${memberError.message}`);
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
  // Any error stops here, BEFORE the accounts are deleted (deleting bugbash-a first would orphan the group).
  function fail(what: string, msg?: string): never { console.error(`cleanup stopped: ${what}${msg ? ` (${msg})` : ""}. Nothing after this step was done; fix it and run cleanup again.`); process.exit(1); }
  const Bucket = process.env.S3_BUCKET!;
  const a = await userId(EMAILS.a);
  let groups: { id: string }[] = [];
  if (a) {
    const r = await admin.from("groups").select("id").eq("name", GROUP).eq("created_by", a);
    if (r.error) fail("could not list the groups", r.error.message);
    groups = r.data ?? [];
  }
  const s3 = new S3Client({ endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION || "auto", forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! } });
  let objects = 0;
  for (const g of groups) {
    const ev = await admin.from("events").select("id").eq("group_id", g.id);
    if (ev.error) fail("could not list the events", ev.error.message);
    for (const e of ev.data ?? []) {
      // 1. Jobs first, so a running job cannot write files back after they are deleted.
      // process_photo jobs carry only photo_id, build_zip jobs carry event_id. Jobs of photos the tester already
      // deleted (no event_id in the payload) are left behind; they are harmless.
      const del1 = await admin.from("jobs").delete().eq("payload->>event_id", e.id);
      if (del1.error) fail("could not delete the event's jobs", del1.error.message);
      const ph = await admin.from("photos").select("id").eq("event_id", e.id);
      if (ph.error) fail("could not list the photos", ph.error.message);
      const ids = (ph.data ?? []).map((p) => p.id);
      for (let n = 0; n < ids.length; n += 100) {
        const del2 = await admin.from("jobs").delete().in("payload->>photo_id", ids.slice(n, n + 100));
        if (del2.error) fail("could not delete the photo jobs", del2.error.message);
      }
      // 2. Storage objects, all pages, in batches of at most 1000 keys.
      let token: string | undefined;
      do {
        let listed: ListObjectsV2CommandOutput;
        try { listed = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${e.id}/`, ContinuationToken: token })); }
        catch (err) { fail("could not list storage objects", (err as Error).message); }
        const Objects = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
        for (let n = 0; n < Objects.length; n += 1000) {
          const batch = Objects.slice(n, n + 1000);
          try {
            const res = await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: batch, Quiet: true } }));
            if (res.Errors?.length) fail(`${res.Errors.length} storage object(s) could not be deleted`, res.Errors[0].Code);
          } catch (err) { fail("could not delete storage objects", (err as Error).message); }
          objects += batch.length;
        }
        token = listed.IsTruncated ? listed.NextContinuationToken : undefined;
      } while (token);
    }
    const dg = await admin.from("groups").delete().eq("id", g.id);
    if (dg.error) fail("could not delete the group", dg.error.message);
  }
  for (const email of Object.values(EMAILS)) {
    const id = await userId(email);
    if (!id) continue;
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) fail(`could not delete ${email}`, error.message);
  }
  console.log(`cleaned: ${groups.length} group(s), ${objects} storage object(s), both bug-bash accounts`);
} else {
  console.log("usage: setup | code a|b | cleanup (use the make bugbash-* targets)");
}
