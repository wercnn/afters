// Group settings: the group's name (the owner edits it), its members and the invite link. Reads as the signed-in
// user, so RLS decides what's visible: non-members get a 404.
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { GroupShell } from "../../../group-shell";
import { SettingsSkeleton } from "../../../page-skeletons";
import { CopyInviteLink } from "../copy-invite-link";
import { GroupName } from "./group-name";
import { GROUP_MAIN, MEMBER_BADGE, MEMBER_ROW, MEMBERS_HEADING, PAGE_TITLE } from "@/lib/layout";
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseForUser } from "@/lib/supabase-server";

// Many-to-one embed: PostgREST returns one profile object (untyped client infers an array).
type Member = { user_id: string; role: string; profiles: { display_name: string | null } | null };

async function Settings({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/groups/${id}/settings`)}`);

  const [groupRes, membersRes] = await Promise.all([
    supabase.from("groups").select("id, name, invite_code").eq("id", id).maybeSingle(),
    supabase.from("group_members").select("user_id, role, profiles(display_name)").eq("group_id", id).order("joined_at"),
  ]);
  const group = readOrThrow(groupRes, "group");
  if (!group) notFound();
  const list = readListOrThrow(membersRes, "members") as unknown as Member[];
  const isOwner = list.some((m) => m.user_id === user.id && m.role === "owner");

  return (
    <GroupShell groupId={id} settingsCurrent>
    <main className={GROUP_MAIN}>
      <h1 data-testid="page-title" className={PAGE_TITLE}>Group settings</h1>
      <section aria-labelledby="name-heading" className="flex flex-col gap-2">
        <h2 id="name-heading" className={MEMBERS_HEADING}>Name</h2>
        <GroupName groupId={id} name={group.name} canEdit={isOwner} />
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
      </section>
      {group.invite_code && (
        <section aria-labelledby="invite-heading" className="flex flex-col gap-2">
          <h2 id="invite-heading" className={MEMBERS_HEADING}>Invite</h2>
          <CopyInviteLink code={group.invite_code} />
        </section>
      )}
    </main>
    </GroupShell>
  );
}

export default function GroupSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <Settings params={params} />
    </Suspense>
  );
}
