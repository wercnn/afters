"use client";

import { useState } from "react";

// Members can read groups.invite_code under RLS (groups: members read), so the page passes it in.
export function CopyInviteLink({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/join/${code}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: nothing useful to show; the sidebar's "Invite friends" link still works.
    }
  }
  return (
    <button type="button" className="btn btn-secondary mt-2 w-full sm:w-auto sm:self-start" onClick={copy}>
      <span role="status">{copied ? "Copied" : "Copy invite link"}</span>
    </button>
  );
}
