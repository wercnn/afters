// Loading placeholders (ADR-0019, docs/design.md "Loading"). They are built from the same components and the same
// class strings as the real pages (lib/layout.ts), so each bar sits where the real text will be. A bar is one
// line of the text it stands in for: `Line` borrows the text classes and is 1lh tall, so a font-size change in
// lib/layout.ts moves the placeholder with it. Nothing here has text, so a screen reader reads only aria-busy.
import { FilmStrip } from "@/components/film-strip";
import {
  EVENT_ACTIONS_BAR_PRE, EVENT_ACTIONS_ROOM, EVENT_DOWNLOAD_SKELETON_W, EVENT_UPLOAD_SKELETON_W, EVENT_ACTIONS_WRAP_PRE, EVENT_MAIN, EVENT_TITLE, FIELD, GROUP_MAIN, HOME_MAIN, HOME_TITLE, MEMBERS_HEADING, MEMBER_BADGE,
  MEMBER_ROW, NAV_ROW, NAV_ROW_SUBTITLE, NAV_ROW_TITLE, PAGE_TITLE, SELECT_ROW, SHELL_ROOT, SIDEBAR_ASIDE, SIDEBAR_BODY,
  SIDEBAR_FOOTER, SIDEBAR_NAME, TOPBAR, TOPBAR_NAME, TOPBAR_PIN,
} from "@/lib/layout";

// One line of text set in `text` classes, drawn as a bar (70% of the line, centred, so stacked lines stay apart).
function Line({ text, bar = "bg-table-2", width }: { text: string; bar?: string; width: string }) {
  return <div className={text}><div className="flex h-[1lh] items-center"><div className={`h-[0.7lh] ${bar} ${width}`} /></div></div>;
}

// The chrome: sidebar from 1024 px, top bar below. Same wrappers and test ids as GroupShell.
function ShellSkeleton({ children }: { children: React.ReactNode }) {
  const bar = "bg-table";
  return (
    <div className={SHELL_ROOT}>
      <aside data-testid="sidebar" aria-hidden="true" className={SIDEBAR_ASIDE}>
        <div className={SIDEBAR_BODY}>
          <Line text={SIDEBAR_NAME} bar={bar} width="w-40" />
          <div className="btn bg-table" />
          <div className="min-h-0 flex-1 overflow-hidden">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={NAV_ROW}>
                <Line text={NAV_ROW_TITLE} bar={bar} width="w-4/5" />
                <Line text={NAV_ROW_SUBTITLE} bar={bar} width="w-1/2" />
              </div>
            ))}
          </div>
          <div className={SIDEBAR_FOOTER}>
            <div className="flex min-h-11 items-center justify-between gap-2">
              <div className={`h-5 w-24 ${bar}`} />
              <div className={`h-5 w-28 ${bar}`} />
            </div>
            <div className="flex min-h-11 items-center justify-between gap-2">
              <div className={`h-5 w-40 ${bar}`} />
              <div className={`h-5 w-16 ${bar}`} />
            </div>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={`lg:hidden ${TOPBAR_PIN}`} aria-hidden="true">
          <div data-testid="topbar" className={TOPBAR}>
            <div className="size-11 shrink-0" />
            <div className="min-w-0 flex-1"><Line text={TOPBAR_NAME} width="w-40" /></div>
            <div className="size-8 shrink-0 bg-table-2" />
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function EventSkeleton() {
  return (
    <ShellSkeleton>
      <main aria-busy="true" className={EVENT_MAIN}>
        <header className="flex flex-col gap-4">
          <div data-testid="page-title" aria-hidden="true"><Line text={`text-[54px] ${EVENT_TITLE}`} width="w-3/4 max-w-xl" /></div>
          <div aria-hidden="true" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div className={`flex flex-col gap-3 ${EVENT_ACTIONS_ROOM}`}>
              <div className="flex items-center gap-3">
                <div className="h-9 w-28 bg-table-2" />
                <div className="h-6 w-40 bg-table-2" />
              </div>
              {/* The "Photos by" row: on a phone it usually wraps to two lines (3+ people and "I was there"). */}
              <div className="flex flex-col gap-2 lg:block">
                <div className="h-11 w-48 bg-table-2" />
                <div className="h-11 w-32 bg-table-2 lg:hidden" />
              </div>
            </div>
          </div>
        </header>
        <div aria-hidden="true" className={EVENT_ACTIONS_WRAP_PRE}>
          <div className={EVENT_ACTIONS_BAR_PRE}>
            <div className={`btn min-w-0 flex-1 bg-table-2 lg:flex-none ${EVENT_UPLOAD_SKELETON_W}`} />
            <div className={`btn min-w-0 flex-1 bg-table-2 lg:flex-none ${EVENT_DOWNLOAD_SKELETON_W}`} />
          </div>
        </div>
        <div aria-hidden="true">
          <div className={SELECT_ROW} />
          <FilmStrip blank={12} />
        </div>
      </main>
    </ShellSkeleton>
  );
}

export function GroupSkeleton() {
  const bar = "bg-table-2";
  const field = (
    <div className="flex flex-col gap-1 font-semibold">
      <Line text="" width="w-16" />
      <div className={`${FIELD} !border-0 ${bar}`} />
    </div>
  );
  return (
    <ShellSkeleton>
      <main aria-busy="true" className={GROUP_MAIN}>
        <section aria-hidden="true" className="flex flex-col gap-3">
          <div data-testid="page-title"><Line text={PAGE_TITLE} width="w-2/3" /></div>
          <div className="flex flex-col gap-3">
            {field}
            {field}
            <div className={`btn w-full ${bar}`} />
          </div>
        </section>
        <section aria-hidden="true" className="flex flex-col gap-2">
          <Line text={MEMBERS_HEADING} width="w-36" />
          <div className="flex flex-col border-t border-rule">
            {[0, 1, 2].map((i) => (
              <div key={i} className={MEMBER_ROW}>
                <div className={`${MEMBER_BADGE} ${bar}`} />
                <Line text="" width="w-40" />
              </div>
            ))}
          </div>
        </section>
      </main>
    </ShellSkeleton>
  );
}

export function SettingsSkeleton() {
  const bar = "bg-table-2";
  return (
    <ShellSkeleton>
      <main aria-busy="true" className={GROUP_MAIN}>
        <div aria-hidden="true" data-testid="page-title"><Line text={PAGE_TITLE} width="w-2/3" /></div>
        <section aria-hidden="true" className="flex flex-col gap-2">
          <Line text={MEMBERS_HEADING} width="w-24" />
          <Line text="text-2xl" width="w-48" />
        </section>
        <section aria-hidden="true" className="flex flex-col gap-2">
          <Line text={MEMBERS_HEADING} width="w-36" />
          <div className="flex flex-col border-t border-rule">
            {[0, 1, 2].map((i) => (
              <div key={i} className={MEMBER_ROW}>
                <div className={`${MEMBER_BADGE} ${bar}`} />
                <Line text="" width="w-40" />
              </div>
            ))}
          </div>
        </section>
      </main>
    </ShellSkeleton>
  );
}

// Home has no shell. It usually redirects; when it doesn't it shows the tilted strip and a title.
export function HomeSkeleton() {
  return (
    <main aria-busy="true" className={HOME_MAIN}>
      <FilmStrip variant="tilted" blank={6} />
      <div aria-hidden="true" className="flex flex-col gap-3 px-4">
        <Line text={HOME_TITLE} width="w-3/4" />
        <Line text="" width="w-2/3" />
      </div>
    </main>
  );
}
