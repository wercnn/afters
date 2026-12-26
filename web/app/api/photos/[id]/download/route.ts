// Download one original. As the user (RLS), so non-members get nothing; then a 60 s presigned GET that
// saves under the original filename (ADR-0006, ADR-0013). People tap this as a link, so every failure is a
// redirect to a page, never JSON: signed out -> sign-in (then back to this link), anything else -> the event with ?error=download.
import { NextResponse } from "next/server";
import { DOWNLOAD_EXPIRES_SECONDS, presignGet } from "@/lib/storage";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const go = (path: string) => NextResponse.redirect(new URL(path, req.url), 302);
  // The service role only finds which event the photo belongs to, to build a redirect. It never presigns.
  const eventOf = async () => {
    const { data } = await supabaseAdmin().from("photos").select("event_id").eq("id", id).maybeSingle();
    return (data?.event_id as string | undefined) ?? null;
  };
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  // Signed out: no lookup at all (that would tell a stranger whether the photo exists). After signing in,
  // the same link runs again as the user, under RLS.
  if (!user) return go(`/signin?next=${encodeURIComponent(`/api/photos/${id}/download`)}`);
  const { data: photo, error } = await supabase
    .from("photos").select("event_id, storage_key, original_filename").eq("id", id).maybeSingle();
  if (error) console.error("photo download read failed", error.message);
  if (!photo) {
    // Hidden by RLS (a non-member sees the event's 404) or deleted (no event to go to).
    const eventId = await eventOf();
    return go(eventId ? `/events/${eventId}?error=download` : "/");
  }
  try {
    const url = await presignGet(photo.storage_key, {
      expiresIn: DOWNLOAD_EXPIRES_SECONDS, downloadName: photo.original_filename ?? "photo",
    });
    return NextResponse.redirect(url, 302);
  } catch (e) {
    console.error("photo download presign failed", e);
    return go(`/events/${photo.event_id}?error=download`);
  }
}
