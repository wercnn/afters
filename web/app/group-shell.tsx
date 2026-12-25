// Group shell: sidebar on desktop, top bar + event chips + slide-in menu on phone (ADR-0019). Loads as the
// signed-in user, so RLS decides what is visible. Must be rendered inside <Suspense> (it reads cookies).
import { supabaseForUser } from "@/lib/supabase-server";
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
  const [group, events, members, me] = await Promise.all([
    supabase.from("groups").select("name").eq("id", groupId).maybeSingle(),
    // Embedded count with a filter on the embed: events with no counted photos still come back (count 0).
    supabase.from("events").select("id, title, date, photos(count)").eq("group_id", groupId)
      .neq("photos.status", "duplicate")
      .order("date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", groupId),
    user ? supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const navEvents: NavEvent[] = (events.data ?? []).map((e) => {
    const n = (e.photos as unknown as { count: number }[] | null)?.[0]?.count ?? 0;
    return { id: e.id, title: e.title, subtitle: `${shortDate(e.date)}, ${n === 0 ? "No photos yet" : n === 1 ? "1 photo" : `${n} photos`}` };
  });
  const count = members.count ?? 0;
  const side = {
    groupId, groupName: group.data?.name ?? "Group", events: navEvents, currentEventId,
    memberLabel: `${count} ${count === 1 ? "member" : "members"}`,
  };
  const initials = ((me.data as { display_name: string | null } | null)?.display_name ?? "").trim().slice(0, 2) || "?";

  return (
    <div className="flex min-h-full flex-1 flex-col lg:flex-row">
      <aside className="hidden w-64 shrink-0 bg-table-2 lg:sticky lg:top-0 lg:block lg:h-screen">
        <Sidebar {...side} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav initials={initials} {...side} />
        {children}
      </div>
    </div>
  );
}
