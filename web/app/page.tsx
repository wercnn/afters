// Home: sends you to your group. One group goes straight in (its newest event with photos, else the group page), several get a list, none get "Start a group".
// Reads as the signed-in user, so RLS decides which groups are listed.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ErrorBanner } from "@/components/error-banner";
import { FilmStrip } from "@/components/film-strip";
import { SubmitButton } from "@/components/submit-button";
import { landingPath } from "@/lib/landing";
import { homeState, noGroupState } from "@/lib/page-state";
import { supabaseForUser } from "@/lib/supabase-server";

async function startGroup(formData: FormData) {
  "use server";
  function back(error: string): never { redirect(`/?error=${error}`); }
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/signin");
  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 1 || name.length > 60) back("name");
  // Only users on the allow-list get here with success: the groups insert policy refuses others (ADR-0021).
  // Both inserts are allowed by RLS (ADR-0013). The creator can read their own empty group, so .select() works.
  const { data: group, error } = await supabase
    .from("groups").insert({ name, created_by: user.id }).select("id").single();
  if (error || !group) back("create");
  const { error: memberError } = await supabase
    .from("group_members").insert({ group_id: group.id, user_id: user.id, role: "owner" });
  if (memberError) {
    // No rollback: deleting needs owner rights, which the failed insert didn't grant. The empty group is
    // visible only to its creator, holds nothing, and a retry makes a new one.
    console.error("start group: owner membership failed", memberError.message);
    back("create");
  }
  redirect(`/groups/${group.id}`);
}

const ERRORS: Record<string, string> = {
  name: "Give the group a name of 1 to 60 characters.",
  create: "Couldn’t start the group just now. Please try again.",
};

async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/signin");

  const [memberships, me] = await Promise.all([
    supabase.from("group_members").select("group_id, groups(name)").eq("user_id", user.id).order("joined_at"),
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
  ]);
  const state = homeState(memberships, me as { data: { display_name: string | null } | null; error: unknown });
  if (state.kind === "error") return <LoadError />;
  // Signed in but never named (code entered, then left): finish the name step first.
  if (state.kind === "name") redirect("/signin");
  if (state.kind === "group") redirect(await landingPath(supabase, state.groupId));
  const displayName = (me.data as { display_name: string }).display_name;
  // Many-to-one embed: one group object (the untyped client infers an array).
  const groups = (memberships.data ?? []) as unknown as { group_id: string; groups: { name: string } | null }[];

  if (groups.length > 1) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 p-[14px] lg:p-7">
        <h1 className="text-[46px] leading-[1.05] font-bold">Your groups</h1>
        <ul className="flex flex-col border-t border-rule">
          {groups.map((g) => (
            <li key={g.group_id} className="border-b border-rule">
              <Link href={`/groups/${g.group_id}`} className="flex min-h-12 items-center py-2 text-[22px] font-semibold">
                {g.groups?.name ?? "Group"}
              </Link>
            </li>
          ))}
        </ul>
      </main>
    );
  }

  // Only users on the allow-list may start groups (ADR-0021). The database enforces it; this just shows the
  // right screen. Everyone else joins through a friend's invite link.
  const canCreate = noGroupState(await supabase.rpc("can_create_groups"));
  if (canCreate === "error") return <LoadError />;
  if (canCreate === "invite") {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 pb-6">
        <FilmStrip variant="tilted" blank={6} />
        <div className="flex flex-1 flex-col gap-3 px-4">
          <h1 className="text-[40px] leading-[1.05] font-bold">You’re not in a group yet</h1>
          <p className="text-ink-2">Ask a friend for their group’s invite link. Opening it lets you join.</p>
          <p className="text-[15px] text-ink-2">Signed in as {displayName}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 pb-6">
      <FilmStrip variant="tilted" blank={6} />
      <form action={startGroup} className="flex flex-1 flex-col gap-3 px-4">
        <h1 className="text-[40px] leading-[1.05] font-bold">Start a group</h1>
        <p className="text-ink-2">Name it, then send friends the invite link.</p>
        <p className="text-[15px] text-ink-2">Signed in as {displayName}</p>
        <div className="mt-auto flex flex-col gap-2">
          {error && ERRORS[error] && <ErrorBanner>{ERRORS[error]}</ErrorBanner>}
          <label htmlFor="name" className="font-semibold">Group name</label>
          <input id="name" name="name" required maxLength={60} className="h-12 w-full border-2 border-ink bg-white px-3 text-[19px]" />
          <SubmitButton className="btn btn-primary w-full">Start the group</SubmitButton>
        </div>
      </form>
    </main>
  );
}

function LoadError() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 pb-6">
      <FilmStrip variant="tilted" blank={6} />
      <div role="alert" className="flex flex-1 flex-col gap-3 px-4">
        <h1 className="text-[40px] leading-[1.05] font-bold">Couldn’t load your groups</h1>
        <p className="text-ink-2">Something went wrong on our side. Reload the page to try again.</p>
      </div>
    </main>
  );
}

// A quiet skeleton: the same strip and blocks, no text.
function HomeSkeleton() {
  return (
    <main aria-busy="true" className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 pb-6">
      <FilmStrip variant="tilted" blank={6} />
      <div className="flex flex-col gap-3 px-4">
        <div className="h-10 w-3/4 bg-table-2" />
        <div className="h-6 w-2/3 bg-table-2" />
      </div>
    </main>
  );
}

export default function HomePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}
