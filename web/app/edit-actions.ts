"use server";
// Editing names and dates (1.8yd). Each action updates only the columns clients may change, as the signed-in user, so
// RLS decides who may (event and group: the group's owner; profile: yourself). Nothing here redirects: the form stays
// open with what was typed when something fails. An update that touches no row (RLS refused it, or the row is gone)
// is a failure too.
import { revalidatePath } from "next/cache";
import { supabaseForUser } from "@/lib/supabase-server";
import { cleanDate, cleanText, DISPLAY_NAME_MAX, EVENT_TITLE_MAX, GROUP_NAME_MAX } from "@/lib/edit-rules";

export type EditResult = { ok: true } | { ok: false; message: string } | null;

const FAILED: EditResult = { ok: false, message: "Couldn’t save. Please try again." };

async function save(table: "events" | "groups" | "profiles", id: string, values: Record<string, string>): Promise<EditResult> {
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return FAILED;
  const { data, error } = await supabase.from(table).update(values).eq("id", id).select("id");
  if (error) { console.error(`${table} edit failed`, error.message); return FAILED; }
  if (!data?.length) return FAILED;
  // Names show in the sidebar, the top bar, the page and the tab title: refresh them all.
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateEvent(eventId: string, _prev: EditResult, form: FormData): Promise<EditResult> {
  const title = cleanText(form.get("title"), EVENT_TITLE_MAX);
  if (!title) return { ok: false, message: `Give the event a name of 1 to ${EVENT_TITLE_MAX} characters.` };
  const date = cleanDate(form.get("date"));
  if (!date) return { ok: false, message: "Pick a date between 2000 and a year from today." };
  return save("events", eventId, { title, date });
}

export async function updateGroupName(groupId: string, _prev: EditResult, form: FormData): Promise<EditResult> {
  const name = cleanText(form.get("name"), GROUP_NAME_MAX);
  if (!name) return { ok: false, message: `Give the group a name of 1 to ${GROUP_NAME_MAX} characters.` };
  return save("groups", groupId, { name });
}

// Yourself: the id comes from the session, never from the form.
export async function updateMyName(_prev: EditResult, form: FormData): Promise<EditResult> {
  const name = cleanText(form.get("name"), DISPLAY_NAME_MAX);
  if (!name) return { ok: false, message: `Type a name of 1 to ${DISPLAY_NAME_MAX} characters.` };
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Couldn’t save. Please try again." };
  return save("profiles", user.id, { display_name: name });
}
