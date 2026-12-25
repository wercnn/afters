// Event page. Reads and writes as the signed-in user, so RLS decides: non-members get a 404, and a user
// can only add or remove their own attendance row (ADR-0013).
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { supabaseForUser } from "@/lib/supabase-server";
import { Uploader } from "./uploader";

// Many-to-one embed: PostgREST returns one profile object (untyped client infers an array).
type Attendee = { user_id: string; profiles: { display_name: string | null } | null };

async function setAttendance(eventId: string, present: boolean) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${eventId}`)}`);
  const { error } = present
    ? await supabase.from("event_attendees").upsert(
        { event_id: eventId, user_id: user.id }, { onConflict: "event_id,user_id", ignoreDuplicates: true })
    : await supabase.from("event_attendees").delete().eq("event_id", eventId).eq("user_id", user.id);
  redirect(`/events/${eventId}${error ? "?error=attendance" : ""}`);
}

async function Event({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/events/${id}`)}`);

  const { data: event } = await supabase
    .from("events").select("id, title, date, group_id, groups(name)").eq("id", id).maybeSingle();
  if (!event) notFound();
  const group = event.groups as unknown as { name: string } | null;
  const { data: attendees } = await supabase
    .from("event_attendees")
    .select("user_id, profiles(display_name)")
    .eq("event_id", id)
    .order("created_at");
  const list = (attendees ?? []) as unknown as Attendee[];
  const there = list.some((a) => a.user_id === user.id);

  return (
    <>
      <h1 className="text-2xl font-semibold">{event.title}</h1>
      <p className="text-zinc-500">
        {event.date} · <Link className="underline" href={`/groups/${event.group_id}`}>{group?.name ?? "Group"}</Link>
      </p>
      {error === "attendance" && (
        <p role="alert" className="text-red-600">Couldn&apos;t update that just now. Please try again.</p>
      )}
      <form action={setAttendance.bind(null, id, !there)}>
        <button className="rounded-lg bg-zinc-900 px-3 py-2 text-white">{there ? "I wasn't there" : "I was there"}</button>
      </form>
      <section aria-labelledby="attendees">
        <h2 id="attendees" className="mb-2 font-medium">Who was there</h2>
        {list.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {list.map((a) => (
              <li key={a.user_id}>{a.profiles?.display_name ?? "Someone"}</li>
            ))}
          </ul>
        ) : (
          <p className="text-zinc-500">Nobody yet</p>
        )}
      </section>
      <Uploader eventId={id} />
    </>
  );
}

export default function EventPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading…</p>}>
        <Event params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
