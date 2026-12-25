// Invite link: /join/<invite_code>. Non-members can't read groups (RLS), so the invite code is checked
// with the service role, and the membership row is inserted by the server action below (ADR-0013).
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { supabaseAdmin, supabaseForUser } from "@/lib/supabase-server";

async function findGroup(code: string) {
  const { data } = await supabaseAdmin().from("groups").select("id, name").eq("invite_code", code).maybeSingle();
  return data;
}

async function joinGroup(code: string) {
  "use server";
  const { data: { user } } = await (await supabaseForUser()).auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/join/${code}`)}`);
  const group = await findGroup(code);
  if (!group) redirect(`/join/${encodeURIComponent(code)}`);
  // Joining twice is harmless; an existing row (e.g. the owner's) is left unchanged.
  const { error } = await supabaseAdmin()
    .from("group_members")
    .upsert({ group_id: group.id, user_id: user.id, role: "member" }, { onConflict: "group_id,user_id", ignoreDuplicates: true });
  if (error) throw new Error("Could not join the group");
  redirect(`/groups/${group.id}`);
}

async function Join({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const group = await findGroup(code);
  if (!group) {
    return <p role="alert">This invite link doesn&apos;t work. Ask a friend for a new one.</p>;
  }

  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const { data: member } = await supabase
      .from("group_members").select("group_id").eq("group_id", group.id).eq("user_id", user.id).maybeSingle();
    if (member) redirect(`/groups/${group.id}`);
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">Join {group.name}</h1>
      {user ? (
        <form action={joinGroup.bind(null, code)}>
          <button className="w-full rounded-lg bg-zinc-900 px-3 py-2 text-white">Join {group.name}</button>
        </form>
      ) : (
        <Link className="rounded-lg bg-zinc-900 px-3 py-2 text-center text-white"
          href={`/signin?next=${encodeURIComponent(`/join/${code}`)}`}>
          Sign in to join
        </Link>
      )}
    </>
  );
}

export default function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading…</p>}>
        <Join params={params} />
      </Suspense>
    </main>
  );
}
