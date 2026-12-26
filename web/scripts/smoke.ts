// Live smoke test against the deployed site (task 1.8b): sign in → upload → thumbnail → download.
// Signs in with an admin-generated code (no email needed, as e2e/delete.spec.ts does), uses a throwaway
// group and event, and cleans them up. Prints step names and pass/fail only: no keys, URLs or codes.
// Run: make smoke (loads .env.production; the worker must be running on Railway).
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { medianIgnoringFirst } from "../lib/median.ts";

process.loadEnvFile(process.env.ENV_FILE ?? new URL("../../.env.production", import.meta.url).pathname);
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is missing in the env file`);
  return v;
};
const SITE = env("PUBLIC_APP_URL").split(",")[0].trim().replace(/\/$/, "");
if (!process.env.ENV_FILE && /127\.0\.0\.1|localhost/.test(env("SUPABASE_URL"))) {
  console.error("SUPABASE_URL points at local Supabase; run this through `make smoke`.");
  process.exit(2);
}
// Speed check (CLAUDE.md edge case 7): median full-page load, first load ignored, must stay under this.
const SPEED_LIMIT_MS = Number(process.env.SMOKE_SPEED_LIMIT_MS) || 1000;
const SPEED_LOADS = 6;
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

function step(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) throw new Error(`smoke failed at: ${name}`);
}

// A 64x64 colourful PNG, so the worker makes a real thumbnail.
function png(): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  };
  const n = 64, seed = Date.now() % 256;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Array.from({ length: n }, (_, y) =>
    Buffer.from([0, ...Array.from({ length: n }, (_, x) => [(x * 4 + seed) % 256, (y * 4) % 256, (x + y + seed) % 256]).flat()]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

async function signedInCookie(email: string): Promise<{ cookie: string; userId: string }> {
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  step("admin code generated", !error && !!link?.properties?.email_otp, error?.message);
  const jar: { name: string; value: string }[] = [];
  // The same cookie format the site's own server client reads (web/lib/supabase-server.ts, @supabase/ssr).
  const ssr = createServerClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    cookies: { getAll: () => jar, setAll: (cs) => { for (const c of cs) jar.push({ name: c.name, value: c.value }); } },
  });
  const { data, error: vErr } = await ssr.auth.verifyOtp({ email, token: link!.properties!.email_otp, type: "email" });
  step("code accepted (verifyOtp type email)", !vErr && !!data.session, vErr?.message);
  return { cookie: jar.map((c) => `${c.name}=${c.value}`).join("; "), userId: data.user!.id };
}

const s3 = new S3Client({
  endpoint: env("S3_ENDPOINT"), region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: env("S3_ACCESS_KEY_ID"), secretAccessKey: env("S3_SECRET_ACCESS_KEY") },
});

async function main() {
  const email = env("SMOKE_TEST_EMAIL");
  const { cookie, userId } = await signedInCookie(email);
  const api = (path: string, init: RequestInit = {}) =>
    fetch(`${SITE}${path}`, { ...init, redirect: "manual", headers: { cookie, ...(init.headers ?? {}) } });

  let groupId: string | undefined, eventId: string | undefined;
  try {
    const { data: group } = await admin.from("groups").insert({ name: "Smoke test", created_by: userId }).select("id").single();
    groupId = group?.id;
    await admin.from("group_members").insert({ group_id: groupId, user_id: userId, role: "owner" });
    const { data: event } = await admin.from("events")
      .insert({ group_id: groupId, title: `Smoke ${new Date().toISOString()}`, date: new Date().toISOString().slice(0, 10), created_by: userId })
      .select("id").single();
    eventId = event?.id;
    step("throwaway group and event created", !!groupId && !!eventId);

    const page = await api(`/events/${eventId}`);
    step("event page loads signed in", page.status === 200, `HTTP ${page.status}`);

    const bytes = png();
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const file = { name: "smoke.png", type: "image/png", bytes: bytes.length, sha256 };
    const prep = await api("/api/uploads/prepare", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId, files: [file] }),
    });
    const prepared = (await prep.json()) as { results?: { status: string; key: string; url: string; contentType: string }[] };
    const up = prepared.results?.[0];
    step("upload prepared", prep.status === 200 && up?.status === "upload", `HTTP ${prep.status}`);

    // The browser's CORS preflight for the direct upload (what the R2 CORS policy must allow).
    const pre = await fetch(up!.url, { method: "OPTIONS", headers: {
      origin: SITE, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" } });
    step("storage allows the site's upload (CORS)", pre.ok && pre.headers.get("access-control-allow-origin") === SITE,
      `HTTP ${pre.status}`);
    const put = await fetch(up!.url, { method: "PUT", headers: { "content-type": up!.contentType }, body: new Uint8Array(bytes) });
    step("original uploaded to storage", put.ok, `HTTP ${put.status}`);

    const done = await api("/api/uploads/complete", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId, key: up!.key, ...file }),
    });
    step("upload completed", done.status === 200, `HTTP ${done.status}`);

    // The worker on Railway picks up process_photo and makes the thumbnail.
    let status = "processing", photoId = "", thumb: string | null = null;
    for (let i = 0; i < 60 && status === "processing"; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const { data: row } = await admin.from("photos").select("id, status, thumb_key").eq("event_id", eventId).maybeSingle();
      status = row?.status ?? "missing"; photoId = row?.id ?? ""; thumb = row?.thumb_key ?? null;
    }
    step("worker processed the photo", status === "ready" && !!thumb, `status ${status}`);

    const dl = await api(`/api/photos/${photoId}/download`);
    const location = dl.headers.get("location");
    step("download link issued", (dl.status === 302 || dl.status === 307) && !!location, `HTTP ${dl.status}`);
    const got = Buffer.from(await (await fetch(location!)).arrayBuffer());
    step("downloaded original matches the upload", createHash("sha256").update(got).digest("hex") === sha256);

    // Signed-in page speed. Reads the whole body, because the pages stream. Redirects are not followed, so a
    // page that bounces would show as a fast failure: require 200.
    const slow: string[] = [];
    for (const path of ["/", `/groups/${groupId}`, `/events/${eventId}`]) {
      const times: number[] = [];
      for (let i = 0; i < SPEED_LOADS; i++) {
        const t0 = performance.now();
        const res = await api(path);
        await res.arrayBuffer();
        times.push(performance.now() - t0);
        // "/" redirects a one-group user to its landing page; that is a normal answer, timed to the redirect.
        // A redirect to /signin means the session was not accepted, so it does not count as a fast load.
        const location = res.headers.get("location");
        const redirectsToSignin = location !== null && new URL(location, SITE).pathname === "/signin";
        const okRedirect = path === "/" && res.status >= 300 && res.status < 400 && !redirectsToSignin;
        if (res.status !== 200 && !okRedirect) {
          step(`speed ${path} loads`, false, `HTTP ${res.status}`);
        }
      }
      const median = Math.round(medianIgnoringFirst(times));
      console.log(`${median <= SPEED_LIMIT_MS ? "ok  " : "FAIL"} speed ${path} median ${median} ms (limit ${SPEED_LIMIT_MS})`);
      if (median > SPEED_LIMIT_MS) slow.push(path);
    }
    if (slow.length) throw new Error(`smoke failed at: speed (${slow.join(", ")} over ${SPEED_LIMIT_MS} ms)`);
    console.log("smoke passed");
  } finally {
    // Remove everything the test made: storage objects, jobs, the event (photos cascade) and the group.
    if (eventId) {
      const Bucket = env("S3_BUCKET");
      const listed = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: `events/${eventId}/` })).catch(() => null);
      const Objects = (listed?.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (Objects.length) await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } })).catch(() => {});
      const { data: photos } = await admin.from("photos").select("id").eq("event_id", eventId);
      const ids = (photos ?? []).map((p) => p.id);
      if (ids.length) await admin.from("jobs").delete().in("payload->>photo_id", ids);
      await admin.from("events").delete().eq("id", eventId);
    }
    if (groupId) await admin.from("groups").delete().eq("id", groupId);
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : "smoke failed"); process.exit(1); });
