"use client";

import { Button } from "@/components/button";
import { InviteStatus, useInviteLink } from "@/components/invite-link";

// Members can read groups.invite_code under RLS (groups: members read), so the page passes it in.
// If the browser refuses the clipboard, the link is shown in a selected, read-only field to copy by hand.
export function CopyInviteLink({ code }: { code: string }) {
  const { copied, manualUrl, field, copy } = useInviteLink(code);
  return (
    <>
      <Button kind="secondary" className="mt-2 w-full sm:w-auto sm:self-start" onClick={() => copy()}>
        {copied ? "Copied" : "Copy invite link"}
      </Button>
      <InviteStatus copied={copied} manualUrl={manualUrl} field={field} />
    </>
  );
}
