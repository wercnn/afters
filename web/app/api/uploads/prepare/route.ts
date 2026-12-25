// Step 1 of an upload: validate the files, skip ones the event already has, and hand out presigned PUT URLs.
// Runs as the user, so RLS decides whether they can see the event (ADR-0013).
import { randomUUID } from "node:crypto";
import { presignPut } from "@/lib/storage";
import { supabaseForUser } from "@/lib/supabase-server";

const MAX_BYTES = 50 * 1024 * 1024;
const HEIC = /\.(heic|heif)$/i;
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "image/heic": "heic", "image/heif": "heif",
};
type FileIn = { name: string; type: string; bytes: number; sha256: string };

function check(f: FileIn): { contentType: string; ext: string } | { reason: string } {
  const isHeic = HEIC.test(f.name);
  if (f.type.startsWith("video/")) return { reason: "Videos aren't supported. Upload photos only." };
  if (!f.type.startsWith("image/") && !isHeic) return { reason: "Only photos can be uploaded." };
  if (!Number.isInteger(f.bytes) || f.bytes <= 0) return { reason: "This file is empty." };
  if (f.bytes > MAX_BYTES) return { reason: `Too large (max ${MAX_BYTES / 1024 / 1024} MB).` };
  if (!/^[0-9a-f]{64}$/.test(f.sha256)) return { reason: "Bad checksum." };
  const contentType = f.type.startsWith("image/") ? f.type : "image/heic";
  const fromName = /\.([A-Za-z0-9]{1,8})$/.exec(f.name)?.[1].toLowerCase();
  return { contentType, ext: fromName ?? EXT_BY_MIME[contentType] ?? "jpg" };
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { eventId?: string; files?: FileIn[] } | null;
  if (!body || typeof body.eventId !== "string" || !Array.isArray(body.files) || body.files.length > 200) {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { data: event } = await supabase.from("events").select("id").eq("id", body.eventId).maybeSingle();
  if (!event) return Response.json({ error: "Not found" }, { status: 404 });

  const { data: existing } = await supabase.from("photos").select("sha256").eq("event_id", event.id);
  const seen = new Set((existing ?? []).map((p) => p.sha256 as string));
  const results = [];
  for (const f of body.files) {
    const checked = check(f);
    if ("reason" in checked) { results.push({ status: "rejected", reason: checked.reason }); continue; }
    if (seen.has(f.sha256)) { results.push({ status: "skipped" }); continue; }
    seen.add(f.sha256);
    const key = `events/${event.id}/originals/${randomUUID()}.${checked.ext}`;
    results.push({
      status: "upload", key, contentType: checked.contentType,
      url: await presignPut(key, checked.contentType, f.bytes),
    });
  }
  return Response.json({ results });
}
