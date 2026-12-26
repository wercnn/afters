"use client";
// Shared by the group page's "Copy invite link" and the sidebar/menu "Invite friends": one copy routine, one
// fallback (a selected read-only field when the clipboard is refused), one status line for screen readers.
import { useEffect, useRef, useState } from "react";

// `onCopied` runs after a successful copy (not after a share-sheet open): the sidebar uses it for the sound and flash.
export function useInviteLink(code: string, onCopied?: () => void) {
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const url = () => `${window.location.origin}/join/${code}`;

  async function copy() {
    const link = url();
    try {
      await navigator.clipboard.writeText(link);
      setManualUrl(null);
      setCopied(true);
      onCopied?.();
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setManualUrl(link);
    }
  }

  // Share sheet only where it is the norm: a coarse pointer (phone or tablet) that also has navigator.share.
  // Desktop browsers have share too, but the owner wants a plain copy there. Cancelling the sheet does nothing;
  // any other share failure copies instead.
  async function invite() {
    const canShare = typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches;
    if (!canShare) return copy();
    try {
      await navigator.share({ url: url() });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      await copy();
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
      <p role="status" className={manualUrl ? "text-ink-2" : "sr-only"}>
        {manualUrl ? "Couldn’t copy. Copy this link:" : copied ? "Invite link copied" : ""}
      </p>
      {manualUrl && (
        <input ref={field} readOnly aria-label="Invite link" value={manualUrl} onFocus={(e) => e.currentTarget.select()}
          className="h-12 w-full border-2 border-ink bg-white px-3 text-[17px]" />
      )}
    </>
  );
}
