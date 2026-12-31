// Group page. Reads as the signed-in user, so RLS decides what's visible: non-members get a 404.
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { GroupShell } from "../../group-shell";
import { GroupSkeleton } from "../../page-skeletons";
import { CopyInviteLink } from "./copy-invite-link";
import { Message } from "@/components/message";
import { FilmStrip } from "@/components/film-strip";
import { SubmitButton } from "@/components/submit-button";
import { FIELD, GROUP_MAIN, MEMBER_BADGE, MEMBER_ROW, MEMBERS_HEADING, PAGE_TITLE } from "@/lib/layout";
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseForUser } from "@/lib/supabase-server";
import { isValidDateString } from "@/lib/upload-rules";

// Many-to-one embed: PostgREST returns one profile object (untyped client infers an array).
// TODO: replace with generated database types (`supabase gen types`) once a task adds them.
type Member = { user_id: string; role: string; profiles: { display_name: string | null } | null };

async function createEvent(groupId: string, formData: FormData) {
  "use server";
  const title = String(formData.get("title") ?? "").trim();
  const date = String(formData.get("date") ?? "");
  // The typed values come back in the URL (capped) so the form isn't emptied; they are only input defaults.
  function back(error: string): never {
    const keep = new URLSearchParams({ error, title: title.slice(0, 80), date: date.slice(0, 10) });
    redirect(`/groups/${groupId}?${keep}`);
  }
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/groups/${groupId}`)}`);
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
  searchParams: Promise<{ error?: string; done?: string; title?: string; date?: string }>;
}) {
  const { id } = await params;
  const { error, done, title: keptTitle, date: keptDate } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/groups/${id}`)}`);

  // Members can read invite_code under RLS ("groups: members read"; only insert/update are column-limited).
  const [groupRes, membersRes, eventsRes] = await Promise.all([
    supabase.from("groups").select("id, name, invite_code").eq("id", id).maybeSingle(),
    supabase.from("group_members").select("user_id, role, profiles(display_name)").eq("group_id", id).order("joined_at"),
    supabase.from("events").select("id, title, date").eq("group_id", id)
      .order("date", { ascending: false }).order("created_at", { ascending: false }),
  ]);
  const group = readOrThrow(groupRes, "group");
  if (!group) notFound();
  const list = readListOrThrow(membersRes, "members") as unknown as Member[];
  const hasEvents = readListOrThrow(eventsRes, "events").length > 0;
  const form = (
    <form action={createEvent.bind(null, id)} id="new-event" className="flex scroll-mt-4 flex-col gap-3">
      {error && ERRORS[error] && <Message kind="error" clearParam="error" id="new-event-error">{ERRORS[error]}</Message>}
      <label className="flex flex-col gap-1 font-semibold">Title
        <input name="title" required maxLength={80} className={`${FIELD} aria-invalid:border-red-text`} defaultValue={keptTitle?.slice(0, 80)}
          aria-invalid={error === "title" || undefined} aria-describedby={error === "title" ? "new-event-error" : undefined} />
      </label>
      <label className="flex flex-col gap-1 font-semibold">Date
        <input name="date" type="date" required className={`${FIELD} aria-invalid:border-red-text`} defaultValue={keptDate && /^\d{4}-\d{2}-\d{2}$/.test(keptDate) ? keptDate : undefined}
          aria-invalid={error === "date" || undefined} aria-describedby={error === "date" ? "new-event-error" : undefined} />
      </label>
      <SubmitButton kind="main" className="w-full">Create event</SubmitButton>
    </form>
  );

  return (
    <GroupShell groupId={id}>
    <main className={GROUP_MAIN}>
      <section className="flex flex-col gap-3">
        {done === "event-deleted" && <Message kind="done" clearParam="done">Event deleted, with all its photos.</Message>}
        {hasEvents ? (
          <h1 data-testid="page-title" className={PAGE_TITLE}>New event</h1>
        ) : (
          <>
            <h1 data-testid="page-title" className={PAGE_TITLE}>What was the first night out?</h1>
            <p className="text-ink-2">Name it, pick the date, then get everyone’s photos in.</p>
            <FilmStrip blank={3} />
          </>
        )}
        {form}
      </section>
      <section id="members" aria-labelledby="members-heading" className="flex flex-col gap-2">
        <h2 id="members-heading" className={MEMBERS_HEADING}>
          {list.length} {list.length === 1 ? "member" : "members"}
        </h2>
        <ul className="flex flex-col border-t border-rule">
          {list.map((m) => {
            const name = m.profiles?.display_name ?? "Someone";
            return (
              <li key={m.user_id} className={MEMBER_ROW}>
                <span aria-hidden="true" className={`${MEMBER_BADGE} bg-ink text-[15px] font-bold text-white`}>
                  {name.slice(0, 2)}
                </span>
                <span>
                  {name}
                  {m.user_id === user.id && <>, that’s you</>}
                  {m.role === "owner" && <span className="text-ink-2"> (owner)</span>}
                </span>
              </li>
            );
          })}
        </ul>
        {group.invite_code && <CopyInviteLink code={group.invite_code} />}
      </section>
    </main>
    </GroupShell>
  );
}

export default function GroupPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; done?: string; title?: string; date?: string }>;
}) {
  return (
    <Suspense fallback={<GroupSkeleton />}>
      <Group params={params} searchParams={searchParams} />
    </Suspense>
  );
}
