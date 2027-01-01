"use server";
// Remove a member (owner) and Leave group (everyone else), 1.8yhb. Both delete one group_members row as the signed-in
// user, so RLS decides who may (migration 20270101000000_leave_or_remove.sql: a member may delete their own row unless
// they own the group; the owner may delete other rows, never their own). Nothing here checks roles itself. Deleting
// 0 rows is a failure (refused, or already gone). Photos stay: only the membership row goes.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseForUser } from "@/lib/supabase-server";

export type MemberResult = { ok: true } | { ok: false; message: string } | null;

async function deleteMembership(groupId: string, userId: string, failure: string): Promise<MemberResult> {
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "You’re signed out. Sign in again and try once more." };
  const { data, error } = await supabase.from("group_members").delete().eq("group_id", groupId).eq("user_id", userId).select("user_id");
  if (error) { console.error("group_members delete failed", error.message); return { ok: false, message: failure }; }
  if (!data?.length) return { ok: false, message: failure };
  // The member count in the sidebar and the list are read in the layout and the page.
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function removeMember(groupId: string, userId: string, _prev: MemberResult): Promise<MemberResult> {
  return deleteMembership(groupId, userId, "Couldn’t remove them. Only the owner can, so check and try again.");
}

// Yourself: the id comes from the session, never from the form.
export async function leaveGroup(groupId: string, _prev: MemberResult): Promise<MemberResult> {
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "You’re signed out. Sign in again and try once more." };
  const res = await deleteMembership(groupId, user.id, "Couldn’t leave the group. Please try again.");
  if (res?.ok) redirect("/");
  return res;
}
