// Step 3 of an upload: after the browser PUT the original, record it. The photos row is inserted as the user
// (RLS checks membership and the key prefix); the job is inserted here with the service role, only for a row
// we just created (clients can't write jobs, ADR-0013).
import { headObject } from "@/lib/storage";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

type Body = { eventId: string; key: string; sha256: string; name: string; type: string; bytes: number };

export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Partial<Body> | null;
  if (!b || typeof b.eventId !== "string" || typeof b.key !== "string" || typeof b.sha256 !== "string"
    || typeof b.name !== "string" || typeof b.type !== "string" || !Number.isInteger(b.bytes)
    || !/^[0-9a-f]{64}$/.test(b.sha256) || !/^[0-9a-f-]{36}$/.test(b.eventId)
    || !new RegExp(`^events/${b.eventId}/originals/[A-Za-z0-9_-]+(\\.[A-Za-z0-9]+)?$`).test(b.key)) {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });

  const size = await headObject(b.key);
  if (size === null || size !== b.bytes) {
    return Response.json({ error: "The upload didn't finish. Please retry." }, { status: 409 });
  }
  const { data: photo, error } = await supabase.from("photos").insert({
    event_id: b.eventId, uploader_id: user.id, storage_key: b.key, original_filename: b.name,
    mime_type: b.type, bytes: b.bytes, sha256: b.sha256,
  }).select("id").single();
  if (error?.code === "23505") return Response.json({ status: "skipped" });
  if (error || !photo) return Response.json({ error: "Couldn't save the photo." }, { status: 403 });

  const { error: jobError } = await supabaseAdmin().from("jobs").insert({ type: "process_photo", payload: { photo_id: photo.id } });
  if (jobError) {
    // Don't leave a photo that will never be processed; deleting it lets the retry start clean.
    await supabase.from("photos").delete().eq("id", photo.id);
    return Response.json({ error: "Couldn't queue the photo. Please retry." }, { status: 500 });
  }
  return Response.json({ status: "done", photoId: photo.id });
}
