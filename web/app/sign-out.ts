"use server";
// Sign out: ends the session (cookies cleared by the server client) and goes to the sign-in page, which says so once.
// If the session could not be ended at all, it goes there with an error instead (lib/sign-out.ts).
import { redirect } from "next/navigation";
import { signOutTarget } from "@/lib/sign-out";
import { supabaseForUser } from "@/lib/supabase-server";

export async function signOut() {
  const supabase = await supabaseForUser();
  redirect(await signOutTarget(supabase));
}
