// Group settings: the group's name (the owner edits it), its members and the invite link. Reads as the signed-in
// user, so RLS decides what's visible: non-members get a 404.
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { GroupShell } from "../../../group-shell";
import { SettingsSkeleton } from "../../../page-skeletons";
import { Message } from "@/components/message";
import { CopyInviteLink } from "../copy-invite-link";
import { DeleteGroup } from "./delete-group";
import { deleteGroup } from "./delete-group-action";
import { GroupName } from "./group-name";
import { MemberRow } from "./member-row";
import { GROUP_MAIN, MEMBERS_HEADING, PAGE_TITLE } from "@/lib/layout";
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseForUser } from "@/lib/supabase-server";

// Many-to-one embed: PostgREST returns one profile object (untyped client infers an array).
type Member = { user_id: string; role: string; profiles: { display_name: string | null } | null };

const DELETE_ERRORS: Record<string, string> = {
  "delete-group-name": "That name doesn’t match. Type the group name exactly to delete it.",
  "delete-group-owner": "Couldn’t delete the group. Only its owner can.",
  "delete-group": "Couldn’t delete the group. Please try again.",
};

async function Settings({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  const { error } = await searchParams;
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

  // What Delete group will remove, counted by the database (head queries, so the 1000-row cap doesn't matter).
  let counts: { events: number; photos: number } | null = null;
  if (isOwner) {
    const [ev, ph] = await Promise.all([
      supabase.from("events").select("id", { count: "exact", head: true }).eq("group_id", id),
      supabase.from("photos").select("id, events!inner(group_id)", { count: "exact", head: true }).eq("events.group_id", id),
    ]);
    if (!ev.error && !ph.error) counts = { events: ev.count ?? 0, photos: ph.count ?? 0 };
  }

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
          {list.map((m) => (
            <MemberRow key={m.user_id} groupId={id} groupName={group.name} userId={m.user_id}
              name={m.profiles?.display_name ?? "Someone"} isYou={m.user_id === user.id}
              isOwner={m.role === "owner"} viewerIsOwner={isOwner} />
          ))}
        </ul>
      </section>
      {group.invite_code && (
        <section aria-labelledby="invite-heading" className="flex flex-col gap-2">
          <h2 id="invite-heading" className={MEMBERS_HEADING}>Invite</h2>
          <CopyInviteLink code={group.invite_code} groupId={id} canReset={isOwner} />
        </section>
      )}
      {error && DELETE_ERRORS[error] && <Message kind="error" clearParam="error">{DELETE_ERRORS[error]}</Message>}
      {isOwner && !counts && <Message kind="error">Couldn’t load Delete group. Reload the page to try again.</Message>}
      {counts && <DeleteGroup name={group.name} eventCount={counts.events} photoCount={counts.photos} action={deleteGroup.bind(null, id)} />}
    </main>
    </GroupShell>
  );
}

export default function GroupSettingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <Settings params={params} searchParams={searchParams} />
    </Suspense>
  );
}
