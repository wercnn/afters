"use client";
// The "you" menu (1.8yg): your initials as a button at the top right (in the phone top bar, and on a laptop at the page's
// top right). It opens a small panel under the button with your name and email, "Change name" and "Sign out".
// Closing uses the shared useFullScreen helper (components/use-full-screen.ts): Escape, Back on a phone, focus in and out,
// Tab kept inside. The backdrop and panel are portalled to <body>, positioned under the button: inside the pinned top bar (z-7) or the
// laptop wrapper (z-8) they would sit under the upload pill and panel (z-30). Tapping outside is a transparent backdrop under the panel, so the tap only closes and never reaches the page.
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/button";
import { useFullScreen } from "@/components/use-full-screen";
import { YouPanel } from "./sign-out-form";

export function YouMenu({ initials, displayName, email }: { initials: string; displayName: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState({ top: 0, right: 0 }); // the button's place when it opened (the page can't scroll while open)
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { close } = useFullScreen({ active: open, onClose: () => setOpen(false), container: panel, opener: button, initialFocus: "button" });
  return (
    <div className="relative shrink-0">
      <Button kind="icon" ref={button} aria-label="Your account" aria-haspopup="dialog" aria-expanded={open} onClick={() => {
        const r = button.current!.getBoundingClientRect();
        setAt({ top: r.bottom + 4, right: Math.max(0, document.documentElement.clientWidth - r.right) });
        setOpen(true);
      }}>
        <span aria-hidden="true" className="flex size-8 items-center justify-center bg-ink text-sm font-bold text-white">{initials}</span>
      </Button>
      {open && createPortal(
        <>
          <div data-testid="you-backdrop" className="fixed inset-0 z-40" onClick={close} />
          <div ref={panel} role="dialog" aria-label="Your account" style={{ top: at.top, right: at.right }}
            className="fixed z-50 w-60 max-w-[calc(100vw-28px)] border border-ink bg-table p-3 text-[17px] shadow-[3px_3px_0_0_var(--color-ink)]">
            <YouPanel displayName={displayName} email={email} />
          </div>
        </>, document.body)}
    </div>
  );
}
