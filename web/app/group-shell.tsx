// Group shell: sidebar on desktop, top bar + slide-in menu on phone (ADR-0019). Loads as the
// signed-in user, so RLS decides what is visible. Must be rendered inside <Suspense> (it reads cookies).
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseForUser } from "@/lib/supabase-server";
import { SHELL_ROOT, SIDEBAR_ASIDE } from "@/lib/layout";
import { YouMenu } from "./you-menu";
import { MobileNav, Sidebar, type NavEvent } from "./nav-menu";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-11-26" -> "26 Nov", straight from the string so no timezone can shift the day.
export function shortDate(date: string) {
  const [, m, d] = date.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

export async function GroupShell({ groupId, currentEventId, children }: {
  groupId: string; currentEventId?: string; children: React.ReactNode;
}) {
  const supabase = await supabaseForUser();
  const { data: { user } } = await supabase.auth.getUser();
  const [group, events, members, mine, me] = await Promise.all([
    supabase.from("groups").select("name, invite_code").eq("id", groupId).maybeSingle(),
    // Embedded count with a filter on the embed: events with no counted photos still come back (count 0).
    supabase.from("events").select("id, title, date, photos(count)").eq("group_id", groupId)
      .neq("photos.status", "duplicate")
      .order("date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", groupId),
    user ? supabase.from("group_members").select("role").eq("group_id", groupId).eq("user_id", user.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    user ? supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  // A failed read is an error page, not an empty menu or a "Group" placeholder.
  const groupRow = readOrThrow(group, "group");
  const eventRows = readListOrThrow(events, "events");
  if (members.error) throw new Error("members read failed", { cause: members.error });
  const mineRow = readOrThrow(mine as { data: { role: string } | null; error: { code?: string; message: string } | null }, "membership");
  const meRow = readOrThrow(me as { data: { display_name: string | null } | null; error: { code?: string; message: string } | null }, "profile");
  const navEvents: NavEvent[] = eventRows.map((e) => {
    const n = (e.photos as unknown as { count: number }[] | null)?.[0]?.count ?? 0;
    return { id: e.id, title: e.title, subtitle: `${shortDate(e.date)}, ${n === 0 ? "No photos yet" : n === 1 ? "1 photo" : `${n} photos`}` };
  });
  const count = members.count ?? 0;
  const side = {
    groupId, groupName: groupRow?.name ?? "Group", inviteCode: groupRow?.invite_code ?? "", events: navEvents, currentEventId,
    isOwner: mineRow?.role === "owner",
    memberLabel: `${count} ${count === 1 ? "member" : "members"}`,
  };
  const displayName = meRow?.display_name?.trim() ?? ""; // empty shows as "Someone", and the form opens empty
  const initials = (meRow?.display_name ?? "").trim().slice(0, 2) || "?";

  return (
    <div className={SHELL_ROOT}>
      <aside data-testid="sidebar" className={SIDEBAR_ASIDE}>
        <Sidebar {...side} />
      </aside>
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* From 1024 px there is no top bar: the same button sits at the page's top right (the titles leave room, lg:pr-14). */}
        <div className="absolute right-[22px] top-[22px] z-[8] hidden lg:block">
          <YouMenu initials={initials} displayName={displayName} email={user?.email ?? ""} />
        </div>
        <MobileNav you={<YouMenu initials={initials} displayName={displayName} email={user?.email ?? ""} />} {...side} />
        {children}
      </div>
    </div>
  );
}
