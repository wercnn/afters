"use client";
// Client half of the group shell: the sidebar body (shared by the desktop sidebar and the slide-in menu),
// plus the phone top bar and the menu itself, the only event list on phone (ADR-0019).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useFullScreen } from "@/components/use-full-screen";
import { InviteStatus, useInviteLink } from "@/components/invite-link";
import { SubmitButton } from "@/components/submit-button";
import { playCue, unlockAudio } from "@/lib/sound";
import { signOut } from "./sign-out";
import {
  NAV_ROW, NAV_ROW_SUBTITLE, NAV_ROW_TITLE, SIDEBAR_BODY, SIDEBAR_FOOTER, SIDEBAR_NAME, TOPBAR, TOPBAR_NAME,
} from "@/lib/layout";

export type NavEvent = { id: string; title: string; subtitle: string };

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const Plus = () => <svg {...icon}><path d="M12 5v14M5 12h14" /></svg>;
const Check = () => <svg {...icon}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
const LinkIcon = () => (
  <svg {...icon}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
);

export function Sidebar({ groupId, groupName, inviteCode, events, currentEventId, memberLabel, displayName, nameId, onNavigate, onClose }: {
  groupId: string; groupName: string; inviteCode: string; events: NavEvent[]; currentEventId?: string; memberLabel: string; displayName: string;
  nameId?: string; onNavigate?: (href: string) => void; onClose?: () => void;
}) {
  // In the slide-in menu a link first closes the menu (through history), then navigates; plain clicks only.
  const go = (href: string) => (e: React.MouseEvent) => {
    if (!onNavigate || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(href);
  };
  // Sound and a white flash over the sidebar/menu when the link is copied (not when the share sheet opens). The flash is skipped
  // for reduced motion; each copy bumps the key, so the animation restarts. 90 ms in, so it lands with the shutter click.
  const [flash, setFlash] = useState(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const invite = useInviteLink(inviteCode, () => {
    playCue("copy");
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash((n) => n + 1), 90);
    }
  }, unlockAudio);
  return (
    <div className={`relative ${SIDEBAR_BODY}`}>
      {flash > 0 && <div key={flash} data-testid="flash" aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 animate-[flash_450ms_ease-out_forwards] bg-white opacity-0" />}
      <div className="flex items-center justify-between gap-2">
        <p id={nameId} className={`min-w-0 truncate ${SIDEBAR_NAME}`}>
          <Link href={`/groups/${groupId}`} onClick={go(`/groups/${groupId}`)} className="hover:underline">{groupName}</Link>
        </p>
        {onClose && (
          <button type="button" data-close aria-label="Close menu" onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center">
            <svg {...icon}><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        )}
      </div>
      <Link href={`/groups/${groupId}#new-event`} onClick={go(`/groups/${groupId}#new-event`)} className="btn btn-primary"><Plus />New event</Link>
      <nav aria-label="Events" className="min-h-0 flex-1 overflow-y-auto">
        <ul className="flex flex-col">
          {events.map((e) => {
            const current = e.id === currentEventId;
            return (
              <li key={e.id}>
                <Link href={`/events/${e.id}`} onClick={go(`/events/${e.id}`)} aria-current={current ? "page" : undefined}
                  className={`${NAV_ROW} ${current ? "bg-ink text-white" : ""}`}>
                  <span className={`truncate ${NAV_ROW_TITLE}`}>{e.title}</span>
                  <span className={`truncate ${NAV_ROW_SUBTITLE} ${current ? "text-stamp" : "text-ink-2"}`}>{e.subtitle}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className={SIDEBAR_FOOTER}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-2">{memberLabel}</span>
          {/* A button, not a link: sharing or copying never leaves the page (menu stays open). After a copy the label
              itself says "Link copied" for 2 s (the status line below stays sr-only, so it is announced once). */}
          <button type="button" onClick={invite.invite} className="flex min-h-11 items-center gap-2 font-semibold">
            {invite.copied ? <Check /> : <LinkIcon />}{invite.copied ? "Link copied" : "Invite friends"}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-ink-2">Signed in as {displayName}</span>
          <form action={signOut} className="shrink-0">
            <SubmitButton className="min-h-11 font-medium underline underline-offset-4">Sign out</SubmitButton>
          </form>
        </div>
        <InviteStatus copied={invite.copied} manualUrl={invite.manualUrl} field={invite.field} />
      </div>
    </div>
  );
}

export function MobileNav({ initials, ...side }: {
  initials: string; groupId: string; groupName: string; inviteCode: string; events: NavEvent[]; currentEventId?: string; memberLabel: string; displayName: string;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const menuBtn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Back, Escape, focus in and out, and the Tab trap come from the shared helper (components/use-full-screen.ts).
  const { close, closeThen } = useFullScreen({ active: open, onClose: () => setOpen(false), container: panel, initialFocus: "[data-close]", opener: menuBtn });

  return (
    <div className="lg:hidden">
      <div data-testid="topbar" className={TOPBAR}>
        <button ref={menuBtn} type="button" aria-label="All events" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
          className="flex size-11 shrink-0 items-center justify-center">
          <svg {...icon}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <p className={`min-w-0 flex-1 truncate ${TOPBAR_NAME}`}>
          <Link href={`/groups/${side.groupId}`} className="hover:underline">{side.groupName}</Link>
        </p>
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center bg-ink text-sm font-bold text-white">{initials}</span>
      </div>
      {open && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-ink/60" onClick={close} />
          <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="menu-group-name"
            className="relative h-full w-[312px] max-w-full animate-[slide-in_200ms_ease-out] bg-table-2 shadow-xl">
            <Sidebar {...side} nameId="menu-group-name" onNavigate={(href) => closeThen(() => router.push(href))} onClose={close} />
          </div>
        </div>
      )}
    </div>
  );
}
