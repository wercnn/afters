"use client";
// Client half of the group shell: the sidebar body (shared by the desktop sidebar and the slide-in menu),
// plus the phone top bar, event chips and the menu itself (ADR-0019).
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export type NavEvent = { id: string; title: string; subtitle: string };

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const Plus = () => <svg {...icon}><path d="M12 5v14M5 12h14" /></svg>;
const LinkIcon = () => (
  <svg {...icon}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
);

export function Sidebar({ groupId, groupName, events, currentEventId, memberLabel, nameId, onNavigate, onClose }: {
  groupId: string; groupName: string; events: NavEvent[]; currentEventId?: string; memberLabel: string;
  nameId?: string; onNavigate?: () => void; onClose?: () => void;
}) {
  return (
    <div className="flex h-full flex-col gap-4 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p id={nameId} className="truncate text-3xl font-bold leading-tight">{groupName}</p>
        {onClose && (
          <button type="button" data-close aria-label="Close menu" onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center">
            <svg {...icon}><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        )}
      </div>
      <Link href={`/groups/${groupId}#new-event`} onClick={onNavigate} className="btn btn-primary"><Plus />New event</Link>
      <nav aria-label="Events" className="min-h-0 flex-1 overflow-y-auto">
        <ul className="flex flex-col">
          {events.map((e) => {
            const current = e.id === currentEventId;
            return (
              <li key={e.id}>
                <Link href={`/events/${e.id}`} onClick={onNavigate} aria-current={current ? "page" : undefined}
                  className={`flex min-h-11 flex-col justify-center px-3 py-2 leading-tight ${current ? "bg-ink text-white" : ""}`}>
                  <span className="truncate text-xl font-semibold">{e.title}</span>
                  <span className={`truncate text-[17px] ${current ? "text-stamp" : "text-ink-2"}`}>{e.subtitle}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="flex items-center justify-between gap-2 border-t border-rule pt-3 text-[17px]">
        <span className="text-ink-2">{memberLabel}</span>
        <Link href={`/groups/${groupId}#members`} onClick={onNavigate} className="flex min-h-11 items-center gap-2 font-semibold">
          <LinkIcon />Invite friends
        </Link>
      </div>
    </div>
  );
}

export function MobileNav({ initials, ...side }: {
  initials: string; groupId: string; groupName: string; events: NavEvent[]; currentEventId?: string; memberLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLUListElement>(null);
  const current = useRef<HTMLAnchorElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    const r = row.current, c = current.current;
    if (r && c) r.scrollLeft = c.offsetLeft - (r.clientWidth - c.offsetWidth) / 2;
  }, []);

  useEffect(() => {
    if (open) {
      panel.current?.querySelector<HTMLElement>("[data-close]")?.focus();
    } else if (wasOpen.current) {
      menuBtn.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (e.key !== "Tab") return;
    const items = panel.current?.querySelectorAll<HTMLElement>("a[href], button");
    if (!items?.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return (
    <div className="lg:hidden">
      <div className="flex h-14 items-center gap-2 px-1.5 pr-3.5">
        <button ref={menuBtn} type="button" aria-label="All events" aria-haspopup="dialog" onClick={() => setOpen(true)}
          className="flex size-11 shrink-0 items-center justify-center">
          <svg {...icon}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <p className="min-w-0 flex-1 truncate text-xl font-semibold">{side.groupName}</p>
        <span className="flex size-8 shrink-0 items-center justify-center bg-ink text-sm font-bold text-white">{initials}</span>
      </div>
      <ul ref={row} className="relative flex gap-2 overflow-x-auto px-3.5 pb-3">
        <li className="shrink-0">
          <Link href={`/groups/${side.groupId}#new-event`} aria-label="New event"
            className="flex size-11 items-center justify-center bg-table-2"><Plus /></Link>
        </li>
        {side.events.map((e) => {
          const cur = e.id === side.currentEventId;
          return (
            <li key={e.id} className="shrink-0">
              <Link ref={cur ? current : undefined} href={`/events/${e.id}`} aria-current={cur ? "page" : undefined}
                className={`flex min-h-11 max-w-[220px] items-center px-4 text-xl font-semibold ${cur ? "bg-ink text-white" : "bg-table-2"}`}>
                <span className="truncate">{e.title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {open && (
        <div className="fixed inset-0 z-50" onKeyDown={onKeyDown}>
          <div className="absolute inset-0 bg-ink/60" onClick={() => setOpen(false)} />
          <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="menu-group-name"
            className="relative h-full w-[312px] max-w-full animate-[slide-in_200ms_ease-out] bg-table-2 shadow-xl">
            <Sidebar {...side} nameId="menu-group-name" onNavigate={() => setOpen(false)} onClose={() => setOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
