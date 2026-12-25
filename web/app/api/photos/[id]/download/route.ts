// Download one original. As the user (RLS), so non-members get 404; then a 60 s presigned GET that
// saves under the original filename (ADR-0006, ADR-0013).
import { NextResponse } from "next/server";
import { DOWNLOAD_EXPIRES_SECONDS, presignGet } from "@/lib/storage";
import { supabaseForUser } from "@/lib/supabase-server";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { data: photo } = await supabase
    .from("photos").select("storage_key, original_filename").eq("id", id).maybeSingle();
  if (!photo) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const url = await presignGet(photo.storage_key, {
    expiresIn: DOWNLOAD_EXPIRES_SECONDS, downloadName: photo.original_filename ?? "photo",
  });
  return NextResponse.redirect(url, 302);
}
