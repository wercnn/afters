"use client";
// Copy invite link, and for the owner a quiet "New link" at its right (1.8yhc). New link turns the row into a question
// (useConfirm): Escape or Keep backs out, the red button makes the new code and the old link stops working.
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/confirm";
import { InviteStatus, useInviteLink } from "@/components/invite-link";
import { Message } from "@/components/message";
import { SubmitButton } from "@/components/submit-button";
import { newInviteLink, type InviteResult } from "./settings/invite-actions";

// Members can read groups.invite_code under RLS (groups: members read), so the page passes it in.
// If the browser refuses the clipboard, the link is shown in a selected, read-only field to copy by hand.
export function CopyInviteLink({ code, groupId, canReset = false }: { code: string; groupId: string; canReset?: boolean }) {
  const { copied, manualUrl, field, copy } = useInviteLink(code);
  const opener = useRef<HTMLButtonElement>(null);
  const confirm = useConfirm({ returnFocus: () => opener.current });
  const [result, action, pending] = useActionState<InviteResult, FormData>(newInviteLink.bind(null, groupId), null);
  // An old refusal is not shown again when the question is asked anew.
  const [staleError, setStaleError] = useState(false);
  const [dismissed, setDismissed] = useState<InviteResult>(null);
  const submit = (form: FormData) => { setStaleError(false); return action(form); };

  // Success: the question gives way to "✓ New link made" where the button was, for 3 s.
  const made = result?.ok === true && dismissed !== result;
  useEffect(() => {
    if (!result?.ok) return;
    const t = setTimeout(() => { setDismissed(result); confirm.cancel(); }, 3000); // cancel(): focus goes back to New link
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  if (confirm.armed !== null && !made) {
    return (
      <div className="flex flex-col gap-2" onKeyDown={(e) => { if (e.key === "Escape" && !pending) confirm.cancel(); }}>
        <p className="font-semibold">Make a new invite link?</p>
        <p className="text-ink-2">The old link stops working. People already in the group stay.</p>
        {result && !result.ok && !staleError && <Message kind="error">{result.message}</Message>}
        <form action={submit} className="flex flex-wrap gap-2">
          <SubmitButton kind="main">Make new link</SubmitButton>
          <Button kind="secondary" autoFocus disabled={pending} onClick={confirm.cancel}>Keep</Button>
        </form>
      </div>
    );
  }
  return (
    <>
      <div className="mt-2 flex items-center justify-between gap-3">
        <Button kind="secondary" onClick={() => copy()}>{copied ? "Copied" : "Copy invite link"}</Button>
        {canReset && (made
          ? <Message kind="saved" as="div" className="flex min-h-11 items-center whitespace-nowrap">✓ New link made</Message>
          : <Button ref={opener} kind="text" onClick={() => { setStaleError(true); confirm.ask(); }}>New link</Button>)}
      </div>
      <InviteStatus copied={copied} manualUrl={manualUrl} field={field} />
    </>
  );
}
