// Group page. Reads as the signed-in user, so RLS decides what's visible: non-members get a 404.
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { supabaseForUser } from "@/lib/supabase-server";

// Many-to-one embed: PostgREST returns one profile object (untyped client infers an array).
// TODO: replace with generated database types (`supabase gen types`) once a task adds them.
type Member = { user_id: string; role: string; profiles: { display_name: string | null } | null };

async function Group({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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

  return (
    <>
      <h1 className="text-2xl font-semibold">{group.name}</h1>
      <section aria-labelledby="members">
        <h2 id="members" className="mb-2 font-medium">Members</h2>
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
    </>
  );
}

export default function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading…</p>}>
        <Group params={params} />
      </Suspense>
    </main>
  );
}
