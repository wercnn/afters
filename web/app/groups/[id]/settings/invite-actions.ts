"use server";
// New invite link (owner), 1.8yhc. The database function public.new_invite_code does the work and refuses anyone who
// isn't the group's owner (42501), so nothing here checks roles. A refusal and a failure get different messages.
import { revalidatePath } from "next/cache";
import { supabaseForUser } from "@/lib/supabase-server";

export type InviteResult = { ok: true } | { ok: false; message: string } | null;

export async function newInviteLink(groupId: string, _prev: InviteResult): Promise<InviteResult> {
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "You’re signed out. Sign in again and try once more." };
  const { data, error } = await supabase.rpc("new_invite_code", { p_group: groupId });
  if (error || typeof data !== "string") {
    if (error) console.error("new_invite_code failed", error.message);
    // 42501 is the database saying you aren't the owner; anything else is the service failing.
    return { ok: false, message: error?.code === "42501"
      ? "Couldn’t make a new link. Only the group’s owner can."
      : "Couldn’t make a new link. Please try again." };
  }
  // The code is read in the layout (sidebar's Invite friends) and on this page (Copy invite link).
  revalidatePath("/", "layout");
  return { ok: true };
}
