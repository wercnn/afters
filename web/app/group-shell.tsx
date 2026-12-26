// Group shell: sidebar on desktop, top bar + slide-in menu on phone (ADR-0019). Loads as the
// signed-in user, so RLS decides what is visible. Must be rendered inside <Suspense> (it reads cookies).
import { readListOrThrow, readOrThrow } from "@/lib/read";
import { supabaseForUser } from "@/lib/supabase-server";
import { FilmStrip } from "@/components/film-strip";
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
    supabase.from("groups").select("name, invite_code").eq("id", groupId).maybeSingle(),
    // Embedded count with a filter on the embed: events with no counted photos still come back (count 0).
    supabase.from("events").select("id, title, date, photos(count)").eq("group_id", groupId)
      .neq("photos.status", "duplicate")
      .order("date", { ascending: false }).order("created_at", { ascending: false }),
    supabase.from("group_members").select("user_id", { count: "exact", head: true }).eq("group_id", groupId),
    user ? supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  // A failed read is an error page, not an empty menu or a "Group" placeholder.
  const groupRow = readOrThrow(group, "group");
  const eventRows = readListOrThrow(events, "events");
  if (members.error) throw new Error("members read failed", { cause: members.error });
  const meRow = readOrThrow(me as { data: { display_name: string | null } | null; error: { code?: string; message: string } | null }, "profile");
  const navEvents: NavEvent[] = eventRows.map((e) => {
    const n = (e.photos as unknown as { count: number }[] | null)?.[0]?.count ?? 0;
    return { id: e.id, title: e.title, subtitle: `${shortDate(e.date)}, ${n === 0 ? "No photos yet" : n === 1 ? "1 photo" : `${n} photos`}` };
  });
  const count = members.count ?? 0;
  const side = {
    groupId, groupName: groupRow?.name ?? "Group", inviteCode: groupRow?.invite_code ?? "", events: navEvents, currentEventId,
    memberLabel: `${count} ${count === 1 ? "member" : "members"}`,
  };
  const initials = (meRow?.display_name ?? "").trim().slice(0, 2) || "?";

  return (
    <div className="flex min-h-full flex-1 flex-col lg:flex-row">
      <aside data-testid="sidebar" className="hidden w-64 shrink-0 bg-table-2 lg:sticky lg:top-0 lg:block lg:h-screen">
        <Sidebar {...side} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav initials={initials} {...side} />
        {children}
      </div>
    </div>
  );
}

// Quiet placeholders for the loading state. A page's Suspense fallback is the whole skeleton, so the chrome
// keeps its place (same sizes and test ids as the real one) and only the content area fills in later.
const block = "bg-table-2";

export function ContentSkeleton() {
  return (
    <main aria-busy="true" className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-[14px] lg:p-7">
      <div className="flex flex-col gap-4">
        <div className={`${block} h-14 w-3/4 max-w-xl lg:h-[72px]`} />
        <div className={`${block} h-6 w-48`} />
      </div>
      <FilmStrip blank={8} />
    </main>
  );
}

export function PageSkeleton() {
  return (
    <div className="flex min-h-full flex-1 flex-col lg:flex-row">
      <aside data-testid="sidebar" className="hidden w-64 shrink-0 bg-table-2 lg:sticky lg:top-0 lg:block lg:h-screen">
        <div className="flex flex-col gap-4 p-3.5">
          <div className="h-9 w-40 bg-table" />
          <div className="h-11 bg-table" />
          <div className="h-11 bg-table" />
          <div className="h-11 bg-table" />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="lg:hidden">
          <div data-testid="topbar" className="flex h-14 items-center gap-2 px-1.5 pr-3.5">
            <div className={`${block} size-11 shrink-0`} />
            <div className={`${block} h-6 w-40 flex-1`} />
            <div className={`${block} size-8 shrink-0`} />
          </div>
        </div>
        <ContentSkeleton />
      </div>
    </div>
  );
}
