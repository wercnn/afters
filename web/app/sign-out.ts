"use server";
// Sign out: ends the session (cookies cleared by the server client) and goes to the sign-in page, which says so once.
import { redirect } from "next/navigation";
import { supabaseForUser } from "@/lib/supabase-server";

export async function signOut() {
  const supabase = await supabaseForUser();
  await supabase.auth.signOut();
  redirect("/signin?done=signed-out");
}
