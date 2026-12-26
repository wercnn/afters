"use client";

import { useEffect, useRef, useState } from "react";

// Members can read groups.invite_code under RLS (groups: members read), so the page passes it in.
// If the browser refuses the clipboard, the link is shown in a selected, read-only field to copy by hand.
export function CopyInviteLink({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  async function copy() {
    const url = `${window.location.origin}/join/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setManualUrl(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setManualUrl(url);
    }
  }
  useEffect(() => {
    if (manualUrl) field.current?.select();
  }, [manualUrl]);
  return (
    <>
      <button type="button" className="btn btn-secondary mt-2 w-full sm:w-auto sm:self-start" onClick={copy}>
        {copied ? "Copied" : "Copy invite link"}
      </button>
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
