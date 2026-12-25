// Group page. Reads as the signed-in user, so RLS decides what's visible: non-members get a 404.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { GroupShell } from "../../group-shell";
import { supabaseForUser } from "@/lib/supabase-server";
import { isValidDateString } from "@/lib/upload-rules";

// Many-to-one embed: PostgREST returns one profile object (untyped client infers an array).
// TODO: replace with generated database types (`supabase gen types`) once a task adds them.
type Member = { user_id: string; role: string; profiles: { display_name: string | null } | null };

async function createEvent(groupId: string, formData: FormData) {
  "use server";
  function back(error: string): never { redirect(`/groups/${groupId}?error=${error}`); }
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/groups/${groupId}`)}`);
  const title = String(formData.get("title") ?? "").trim();
  const date = String(formData.get("date") ?? "");
  if (title.length < 1 || title.length > 80) back("title");
  if (!isValidDateString(date)) back("date");
  // Only these columns are granted to clients (ADR-0013); status keeps its default.
  const { data, error } = await supabase
    .from("events")
    .insert({ group_id: groupId, title, date, created_by: user.id })
    .select("id")
    .single();
  if (error || !data) back("create");
  redirect(`/events/${data.id}`);
}

const ERRORS: Record<string, string> = {
  title: "Give the event a title of 1 to 80 characters.",
  date: "Pick a valid date.",
  create: "Couldn't create the event just now. Please try again.",
};

async function Group({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/groups/${id}`)}`);

  const { data: group } = await supabase.from("groups").select("id, name").eq("id", id).maybeSingle();
  if (!group) notFound();
  const { data: members } = await supabase
    .from("group_members")
    .select("user_id, role, profiles(display_name)")
    .eq("group_id", id)
    .order("joined_at");

  const { data: events } = await supabase
    .from("events")
    .select("id, title, date")
    .eq("group_id", id)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false });

  return (
    <GroupShell groupId={id}>
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-[14px] lg:p-7">
      <h1 className="text-2xl font-semibold">{group.name}</h1>
      <section aria-labelledby="events">
        <h2 id="events" className="mb-2 font-medium">Events</h2>
        {events && events.length > 0 ? (
          <ul className="flex flex-col">
            {events.map((e) => (
              <li key={e.id} className="py-2">
                <Link className="underline" href={`/events/${e.id}`}>{e.title}</Link>
                <span className="text-zinc-500"> {e.date}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-zinc-500">No events yet. Create the first one below.</p>
        )}
        <form action={createEvent.bind(null, id)} id="new-event" className="mt-3 flex scroll-mt-4 flex-col gap-2">
          <h3 className="font-medium">New event</h3>
          {error && ERRORS[error] && <p role="alert" className="text-red-600">{ERRORS[error]}</p>}
          <label className="flex flex-col gap-1">Title
            <input name="title" required maxLength={80} className="min-h-11 w-full rounded-lg border px-3 py-2 text-base" />
          </label>
          <label className="flex flex-col gap-1">Date
            <input name="date" type="date" required className="min-h-11 w-full rounded-lg border px-3 py-2 text-base" />
          </label>
          <button className="min-h-11 rounded-lg bg-zinc-900 px-4 py-2 text-white">Create event</button>
        </form>
      </section>
      <section id="members" aria-labelledby="members-heading">
        <h2 id="members-heading" className="mb-2 font-medium">Members</h2>
        <ul className="flex flex-col gap-1">
          {((members ?? []) as unknown as Member[]).map((m) => (
            <li key={m.user_id}>
              {m.profiles?.display_name ?? "Someone"}
              {m.role === "owner" && <span className="text-zinc-500"> (owner)</span>}
              {m.user_id === user.id && <span className="text-zinc-500"> (you)</span>}
            </li>
          ))}
        </ul>
      </section>
    </main>
    </GroupShell>
  );
}

export default function GroupPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense fallback={<main className="p-[14px] lg:p-7">Loading…</main>}>
      <Group params={params} searchParams={searchParams} />
    </Suspense>
  );
}
