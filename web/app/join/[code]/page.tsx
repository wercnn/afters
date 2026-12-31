// Invite link: /join/<invite_code>. Non-members can't read groups (RLS), so the invite code is checked
// with the service role, and the membership row is inserted by the server action below (ADR-0013).
import { Message } from "@/components/message";
import { ButtonLink } from "@/components/button";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { NotHere } from "@/components/not-here";
import { FilmStrip } from "@/components/film-strip";
import { SubmitButton } from "@/components/submit-button";
import { landingPath } from "@/lib/landing";
import { hasName as nameIsSet, joinLookup } from "@/lib/page-state";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

async function findGroup(code: string) {
  const res = await supabaseAdmin().from("groups").select("id, name").eq("invite_code", code).maybeSingle();
  return joinLookup(res as { data: { id: string; name: string } | null; error: unknown });
}

const CHECK_ERROR = "Couldn’t check this invite link just now. Reload the page to try again.";

// A signed-in user who never picked a name goes through the name step first, then comes back here.
function nameFirst(code: string): never {
  redirect(`/signin?next=${encodeURIComponent(`/join/${code}`)}`);
}

async function hasName(supabase: Awaited<ReturnType<typeof supabaseForUser>>, userId: string) {
  const { data, error } = await supabase.from("profiles").select("display_name").eq("id", userId).maybeSingle();
  if (error) return null;
  return nameIsSet(data?.display_name);
}

async function joinGroup(code: string) {
  "use server";
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) nameFirst(code);
  const named = await hasName(supabase, user.id);
  if (named === null) redirect(`/join/${encodeURIComponent(code)}?error=join`);
  if (!named) nameFirst(code);
  const found = await findGroup(code);
  if (found.kind !== "found") redirect(`/join/${encodeURIComponent(code)}`);
  const group = found.group;
  // Joining twice is harmless; an existing row (e.g. the owner's) is left unchanged.
  const { error } = await supabaseAdmin()
    .from("group_members")
    .upsert({ group_id: group.id, user_id: user.id, role: "member" }, { onConflict: "group_id,user_id", ignoreDuplicates: true });
  if (error) redirect(`/join/${encodeURIComponent(code)}?error=join`);
  redirect(await landingPath(supabase, group.id));
}

async function Join({ params, searchParams }: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { code } = await params;
  const { error } = await searchParams;
  const found = await findGroup(code);
  if (found.kind === "error") return <Message kind="error" className="p-4">{CHECK_ERROR}</Message>;
  if (found.kind === "missing") {
    return <NotHere title="This invite link doesn’t work">Ask a friend for a new one.</NotHere>;
  }

  const group = found.group;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const named = await hasName(supabase, user.id);
    if (named === null) return <Message kind="error" className="p-4">{CHECK_ERROR}</Message>;
    if (!named) nameFirst(code);
    const { data: member, error: memberError } = await supabase
      .from("group_members").select("group_id").eq("group_id", group.id).eq("user_id", user.id).maybeSingle();
    if (memberError) return <Message kind="error" className="p-4">{CHECK_ERROR}</Message>;
    // Already a member: the invite points at the group, so go there (the landing rule is only for a fresh join).
    if (member) redirect(`/groups/${group.id}`);
  }

  return (
    <>
      <FilmStrip variant="tilted" blank={6} />
      <div className="flex flex-1 flex-col gap-3 px-4 pb-6">
        <h1 className="text-[46px] leading-[1.05] font-bold">Join {group.name}</h1>
        <p className="text-ink-2">See everyone’s photos from your nights out, and add your own.</p>
        {error === "join" && <Message kind="error" clearParam="error">Couldn’t join just now. Please try again.</Message>}
        <div className="mt-auto">
          {user ? (
            <form action={joinGroup.bind(null, code)}>
              <SubmitButton kind="main" className="w-full">Join {group.name}</SubmitButton>
            </form>
          ) : (
            <ButtonLink kind="main" className="w-full" href={`/signin?next=${encodeURIComponent(`/join/${code}`)}`}>
              Sign in to join
            </ButtonLink>
          )}
        </div>
      </div>
    </>
  );
}

export default function JoinPage({ params, searchParams }: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4">
      <Suspense fallback={<div aria-busy="true" className="m-4 h-64 bg-table-2" />}>
        <Join params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
