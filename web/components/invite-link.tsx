"use client";
// Shared by the group page's "Copy invite link" and the sidebar/menu "Invite friends": one copy routine, one
// fallback (a selected read-only field when the clipboard is refused), one status line for screen readers.
import { useEffect, useRef, useState } from "react";
import { Message } from "@/components/message";

// `onTap` runs synchronously at the start of the tap (to unlock audio inside the gesture). `onDone` runs once per invite:
// after a successful copy, or as the share sheet opens on a phone (owner, 27 Dec: phones never copy, so waiting for a
// copy meant phones never heard it). The sidebar uses it for the sound and flash.
export function useInviteLink(code: string, onDone?: () => void, onTap?: () => void) {
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const url = () => `${window.location.origin}/join/${code}`;

  const done = () => { try { onDone?.(); } catch { /* the sound and flash are extras */ } };

  async function copy(cue = true) {
    onTap?.();
    const link = url();
    let ok = false;
    try {
      await navigator.clipboard.writeText(link);
      setManualUrl(null);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
      ok = true;
    } catch {
      setCopied(false);
      setManualUrl(link);
    }
    // Outside the try: a throwing callback must not turn a good copy into the copy-by-hand fallback.
    if (ok && cue) done();
  }

  // Share sheet only where it is the norm: a coarse pointer (phone or tablet) that also has navigator.share.
  // Desktop browsers have share too, but the owner wants a plain copy there. Cancelling the sheet does nothing;
  // any other share failure copies instead.
  async function invite() {
    onTap?.();
    const canShare = typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
    if (!canShare) return copy();
    // The sound plays as the sheet opens, inside the tap; a later copy after a failed share doesn't play it twice.
    done();
    try {
      await navigator.share({ url: url() });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      await copy(false);
    }
  }

  useEffect(() => {
    if (manualUrl) field.current?.select();
  }, [manualUrl]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { copied, manualUrl, field, copy, invite };
}

export function InviteStatus({ copied, manualUrl, field }: {
  copied: boolean; manualUrl: string | null; field: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <>
      {/* Next to the button, not inside it, so a screen reader announces the result. */}
      <Message kind={manualUrl ? "note" : "hidden"}>
        {manualUrl ? "Couldn’t copy. Copy this link:" : copied ? "Invite link copied" : ""}
      </Message>
      {manualUrl && (
        <input ref={field} readOnly aria-label="Invite link" value={manualUrl} onFocus={(e) => e.currentTarget.select()}
          className="h-12 w-full border-2 border-ink bg-white px-3 text-[17px]" />
      )}
    </>
  );
}
