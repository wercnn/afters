// Group page. Reads as the signed-in user, so RLS decides what's visible: non-members get a 404.
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { GroupShell, PageSkeleton } from "../../group-shell";
import { CopyInviteLink } from "./copy-invite-link";
import { ErrorBanner } from "@/components/error-banner";
import { FilmStrip } from "@/components/film-strip";
import { SubmitButton } from "@/components/submit-button";
import { readListOrThrow, readOrThrow } from "@/lib/read";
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

  const group = readOrThrow(await supabase.from("groups").select("id, name").eq("id", id).maybeSingle(), "group");
  if (!group) notFound();
  const membersRes = await supabase
    .from("group_members")
    .select("user_id, role, profiles(display_name)")
    .eq("group_id", id)
    .order("joined_at");

  const eventsRes = await supabase
    .from("events")
    .select("id, title, date")
    .eq("group_id", id)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false });

  const list = readListOrThrow(membersRes, "members") as unknown as Member[];
  const hasEvents = readListOrThrow(eventsRes, "events").length > 0;
  // Members can read invite_code under RLS ("groups: members read"; only insert/update are column-limited).
  const invite = readOrThrow(await supabase.from("groups").select("invite_code").eq("id", id).maybeSingle(), "invite code");
  if (!invite) notFound();
  const field = "h-12 w-full border-2 border-ink bg-white px-3 text-[19px] font-medium";
  const form = (
    <form action={createEvent.bind(null, id)} id="new-event" className="flex scroll-mt-4 flex-col gap-3">
      {error && ERRORS[error] && <ErrorBanner>{ERRORS[error]}</ErrorBanner>}
      <label className="flex flex-col gap-1 font-semibold">Title
        <input name="title" required maxLength={80} className={field} />
      </label>
      <label className="flex flex-col gap-1 font-semibold">Date
        <input name="date" type="date" required className={field} />
      </label>
      <SubmitButton className="btn btn-primary w-full">Create event</SubmitButton>
    </form>
  );

  return (
    <GroupShell groupId={id}>
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 p-[14px] lg:p-7">
      <section className="flex flex-col gap-3">
        {hasEvents ? (
          <h1 className="text-[46px] leading-[1.05] font-bold">New event</h1>
        ) : (
          <>
            <h1 className="text-[46px] leading-[1.05] font-bold">What was the first night out?</h1>
            <p className="text-ink-2">Name it, pick the date, then get everyone’s photos in.</p>
            <FilmStrip blank={3} />
          </>
        )}
        {form}
      </section>
      <section id="members" aria-labelledby="members-heading" className="flex flex-col gap-2">
        <h2 id="members-heading" className="text-[28px] leading-tight font-bold">
          {list.length} {list.length === 1 ? "member" : "members"}
        </h2>
        <ul className="flex flex-col border-t border-rule">
          {list.map((m) => {
            const name = m.profiles?.display_name ?? "Someone";
            return (
              <li key={m.user_id} className="flex items-center gap-3 border-b border-rule py-2">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center bg-ink text-[15px] font-bold text-white">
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
        {invite?.invite_code && <CopyInviteLink code={invite.invite_code} />}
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
    <Suspense fallback={<PageSkeleton />}>
      <Group params={params} searchParams={searchParams} />
    </Suspense>
  );
}
