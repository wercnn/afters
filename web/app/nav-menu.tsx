"use client";
// Client half of the group shell: the sidebar body (shared by the desktop sidebar and the slide-in menu),
// plus the phone top bar and the menu itself, the only event list on phone (ADR-0019).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/button";
import { useFullScreen } from "@/components/use-full-screen";
import { InviteStatus, useInviteLink } from "@/components/invite-link";
import { playCue, unlockAudio } from "@/lib/sound";
import {
  NAV_ROW, NAV_ROW_SUBTITLE, NAV_ROW_TITLE, SIDEBAR_BODY, SIDEBAR_FOOTER, SIDEBAR_NAME, TOPBAR, TOPBAR_NAME, TOPBAR_PIN,
} from "@/lib/layout";

export type NavEvent = { id: string; title: string; subtitle: string };

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const Plus = () => <svg {...icon}><path d="M12 5v14M5 12h14" /></svg>;
const Check = () => <svg {...icon}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
// A cog (eight teeth) at 22 px: at the 16 px of the other icons a plain gear read as a sun.
const Gear = () => (
  <svg {...icon} width={22} height={22} strokeWidth={1.8} strokeLinejoin="round">
    <circle cx="12" cy="12" r="3.2" />
    <path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.5 2.5a7.5 7.5 0 0 0-2.6 1.5l-2.3-.9-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9a7.5 7.5 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.5 7.5 0 0 0 2.6-1.5l2.3.9 2-3.4-2-1.5Z" />
  </svg>
);
const LinkIcon = () => (
  <svg {...icon}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
);

export function Sidebar({ groupId, groupName, inviteCode, events, currentEventId, memberLabel, settingsCurrent, nameId, onNavigate, onClose }: {
  groupId: string; groupName: string; inviteCode: string; events: NavEvent[]; currentEventId?: string; memberLabel: string; settingsCurrent?: boolean;
  nameId?: string; onNavigate?: (href: string) => void; onClose?: () => void;
}) {
  // In the slide-in menu a link first closes the menu (through history), then navigates; plain clicks only.
  const go = (href: string) => (e: React.MouseEvent) => {
    if (!onNavigate || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(href);
  };
  // Sound and a white flash over the sidebar/menu on each invite: after a copy, or as the share sheet opens on a phone. The flash is skipped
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
      <div className="flex w-full items-center justify-between gap-2">
        <p id={nameId} className={`min-w-0 flex-1 truncate ${SIDEBAR_NAME}`}>
          <Link href={`/groups/${groupId}`} onClick={go(`/groups/${groupId}`)} className="hover:underline">{groupName}</Link>
        </p>
        {/* The gear sits at the right end of the name's row (owner, 1 Jan), before the phone menu's close button. Everyone
            sees it; the page decides what each member may change. */}
        {/* On a phone the gear is pulled right, tight against the close button (owner, 1 Jan). On a laptop it stays inside
            the sidebar's edge, so its black "you are here" box never hangs past it. */}
        <div className="flex shrink-0 items-center">
          <ButtonLink kind="icon" href={`/groups/${groupId}/settings`} onClick={go(`/groups/${groupId}/settings`)} aria-label="Group settings" title="Group settings"
            aria-current={settingsCurrent ? "page" : undefined} className={`${onClose ? "-mr-2" : ""} ${settingsCurrent ? "bg-ink text-white" : ""}`}><Gear /></ButtonLink>
          {onClose && (
            <Button kind="icon" data-close aria-label="Close menu" onClick={onClose}>
              <svg {...icon}><path d="M6 6l12 12M18 6L6 18" /></svg>
            </Button>
          )}
        </div>
      </div>
      <ButtonLink kind="main" href={`/groups/${groupId}#new-event`} onClick={go(`/groups/${groupId}#new-event`)}><Plus />New event</ButtonLink>
      <nav aria-label="Events" className="min-h-0 flex-1 overflow-y-auto">
        <ul className="flex flex-col">
          {events.map((e) => {
            const current = e.id === currentEventId;
            return (
              <li key={e.id}>
                <ButtonLink kind="bare" href={`/events/${e.id}`} onClick={go(`/events/${e.id}`)} aria-current={current ? "page" : undefined}
                  className={`${NAV_ROW} ${current ? "bg-ink text-white" : ""}`}>
                  <span className={`truncate ${NAV_ROW_TITLE}`}>{e.title}</span>
                  <span className={`truncate ${NAV_ROW_SUBTITLE} ${current ? "text-stamp" : "text-ink-2"}`}>{e.subtitle}</span>
                </ButtonLink>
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
          <Button kind="action" onClick={invite.invite}>
            {invite.copied ? <Check /> : <LinkIcon />}{invite.copied ? "Link copied" : "Invite friends"}
          </Button>
        </div>
        <InviteStatus copied={invite.copied} manualUrl={invite.manualUrl} field={invite.field} />
      </div>
    </div>
  );
}

export function MobileNav({ you, ...side }: {
  you: React.ReactNode; groupId: string; groupName: string; inviteCode: string; events: NavEvent[]; currentEventId?: string; memberLabel: string; settingsCurrent?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const menuBtn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Back, Escape, focus in and out, and the Tab trap come from the shared helper (components/use-full-screen.ts).
  const { close, closeThen } = useFullScreen({ active: open, onClose: () => setOpen(false), container: panel, initialFocus: "[data-close]", opener: menuBtn });

  // The bar is pinned (sticky, its own stacking context), so the open menu is a sibling, not inside it: inside, its
  // z-50 would only count within the bar's z-[7], and the upload pill (z-30) would paint over the open menu.
  return (
    <>
    <div className={`lg:hidden ${TOPBAR_PIN}`}>
      <div data-testid="topbar" className={TOPBAR}>
        <Button kind="icon" ref={menuBtn} aria-label="All events" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <svg {...icon}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </Button>
        <p className={`min-w-0 flex-1 truncate ${TOPBAR_NAME}`}>
          <Link href={`/groups/${side.groupId}`} className="hover:underline">{side.groupName}</Link>
        </p>
        {you}
      </div>
    </div>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/60" onClick={close} />
          <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="menu-group-name"
            className="pt-safe pl-[env(safe-area-inset-left,0px)] relative h-full w-[312px] max-w-full animate-[slide-in_200ms_ease-out] bg-table-2 shadow-xl">
            <Sidebar {...side} nameId="menu-group-name" onNavigate={(href) => closeThen(() => router.push(href))} onClose={close} />
          </div>
        </div>
      )}
    </>
  );
}
