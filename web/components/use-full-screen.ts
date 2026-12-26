"use client";
// One behaviour for every full-screen or overlay view (CLAUDE.md "Edge cases"): the photo viewer, the phone
// upload panel and the slide-in menu all use it, so they cannot drift apart.
//  - Back closes it. Opening pushes one history entry; popstate closes; a programmatic close goes back once.
//  - A second close while the first is still going back is ignored (a double tap must not leave the page).
//  - Escape closes it. Focus moves in on open, Tab stays inside, and focus returns to the opener on close.
//  - The page behind does not scroll while it is open.
// With several open at once, only the newest one reacts to Escape and Tab.
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MARK = "fullScreen";
const stack: symbol[] = [];

export function useFullScreen({ active, onClose, container, initialFocus = "[data-autofocus]", opener, fallback }: {
  active: boolean;
  onClose: () => void;
  container: RefObject<HTMLElement | null>;
  /** CSS selector (inside the container) of the element to focus on open; falls back to the first focusable one. */
  initialFocus?: string;
  /** Element to focus on close. Defaults to whatever had focus when it opened. */
  opener?: RefObject<HTMLElement | null>;
  /** Where focus goes on close when the opener is gone from the page (e.g. its photo was deleted). */
  fallback?: () => HTMLElement | null;
}) {
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  const pushed = useRef(false);   // our history entry is in the stack
  const going = useRef(false);    // a history.back() is in flight
  const alive = useRef(false);    // keeps React's dev-only double mount from popping the entry early

  // Every way of closing goes through history.back(), so the entry never lingers and popstate is the one place
  // that closes. If the view unmounts or deactivates some other way, the entry is popped in the cleanup.
  const after = useRef<(() => void) | null>(null);
  const close = (then?: () => void) => {
    if (going.current) return;
    after.current = then ?? null;
    if (pushed.current && history.state?.[MARK]) { going.current = true; history.back(); }
    else { onCloseRef.current(); const f = after.current; after.current = null; f?.(); }
  };
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });
  // Close first, then run `then` (a link inside the view: leave through history so no stale entry is left behind).
  const closeThen = (then: () => void) => close(then);

  useEffect(() => {
    if (!active) return;
    const me = Symbol("full-screen");
    stack.push(me);
    alive.current = true;
    if (!pushed.current) { history.pushState({ [MARK]: true }, ""); pushed.current = true; }
    const onPop = () => { pushed.current = false; going.current = false; onCloseRef.current(); const f = after.current; after.current = null; f?.(); };
    window.addEventListener("popstate", onPop);

    const from = opener?.current ?? (document.activeElement as HTMLElement | null);
    const box = container.current;
    (box?.querySelector<HTMLElement>(initialFocus) ?? box?.querySelector<HTMLElement>(FOCUSABLE))?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === "Escape") { closeRef.current(); return; }
      if (e.key !== "Tab" || !container.current) return;
      const els = Array.from(container.current.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((el) => el.getClientRects().length > 0);   // skip CSS-hidden ones (display: none)
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1], at = document.activeElement;
      const outside = !container.current.contains(at);
      if (e.shiftKey && (at === first || outside)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || outside)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey);

    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      stack.splice(stack.indexOf(me), 1);
      alive.current = false;
      if (from && from !== document.body && from.isConnected) from.focus(); else fallback?.()?.focus();
      setTimeout(() => {
        if (!alive.current && pushed.current && history.state?.[MARK]) { pushed.current = false; going.current = false; history.back(); }
      }, 0);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refs and the selector are stable for a view's life
  }, [active]);

  return { close: () => close(), closeThen };
}
