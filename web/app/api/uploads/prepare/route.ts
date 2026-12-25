// Step 1 of an upload: validate the files, skip ones the event already has, and hand out presigned PUT URLs.
// Runs as the user, so RLS decides whether they can see the event (ADR-0013).
import { randomUUID } from "node:crypto";
import { presignPut } from "@/lib/storage";
import { supabaseForUser } from "@/lib/supabase-server";
import { extensionFor, isFileDesc, validateFile } from "@/lib/upload-rules";


export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { eventId?: unknown; files?: unknown } | null;
  if (!body || typeof body !== "object" || typeof body.eventId !== "string" || !/^[0-9a-f-]{36}$/.test(body.eventId) || !Array.isArray(body.files) || body.files.length > 200
    || !body.files.every(isFileDesc)) {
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
  for (const raw of body.files) {
    const checked = validateFile(raw);
    if (!checked.ok) { results.push({ status: "rejected", reason: checked.reason }); continue; }
    const f = checked.file;
    if (seen.has(f.sha256)) { results.push({ status: "skipped" }); continue; }
    seen.add(f.sha256);
    const key = `events/${event.id}/originals/${randomUUID()}.${extensionFor(checked.contentType, f.name)}`;
    results.push({
      status: "upload", key, contentType: checked.contentType,
      url: await presignPut(key, checked.contentType, f.bytes),
    });
  }
  return Response.json({ results });
}
