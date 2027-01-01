"use client";
// One row of the member list (1.8yhb). The owner gets a quiet "Remove" on every other row; everyone else gets "Leave" on
// their own row; the owner gets neither on their own. Pressing it turns the row into a question (useConfirm): Escape
// or the grey button backs out, the red button does it. Photos stay either way.
import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/confirm";
import { Message } from "@/components/message";
import { SubmitButton } from "@/components/submit-button";
import { MEMBER_BADGE, MEMBER_ROW } from "@/lib/layout";
import { leaveGroup, removeMember, type MemberResult } from "./member-actions";

export function MemberRow({ groupId, groupName, userId, name, isYou, isOwner, viewerIsOwner }: {
  groupId: string; groupName: string; userId: string; name: string; isYou: boolean; isOwner: boolean; viewerIsOwner: boolean;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const confirm = useConfirm({ returnFocus: () => opener.current });
  const [result, action, pending] = useActionState<MemberResult, FormData>(
    isYou ? leaveGroup.bind(null, groupId) : removeMember.bind(null, groupId, userId), null);
  // An old refusal is not shown again when the question is asked anew.
  const [staleError, setStaleError] = useState(false);
  const submit = (form: FormData) => { setStaleError(false); return action(form); };
  const leaving = isYou;
  // Remove: only the owner, on other people. Leave: only on your own row, and not for the owner.
  const canAct = leaving ? !isOwner : viewerIsOwner && !isOwner;

  if (confirm.armed !== null) {
    return (
      <li className="flex flex-col gap-2 border-b border-rule py-3" onKeyDown={(e) => { if (e.key === "Escape" && !pending) confirm.cancel(); }}>
        <p className="font-semibold">{leaving ? `Leave ${groupName}?` : `Remove ${name} from ${groupName}?`}</p>
        <p className="text-ink-2">
          {leaving
            ? "Your photos stay in the group unless you delete them first. You’ll need a new invite to come back."
            : "Their photos stay. They can come back only with an invite link."}
        </p>
        {result && !result.ok && !staleError && <Message kind="error">{result.message}</Message>}
        <form action={submit} className="flex flex-wrap gap-2">
          <SubmitButton kind="main">{leaving ? "Leave group" : "Remove"}</SubmitButton>
          <Button kind="secondary" autoFocus disabled={pending} onClick={confirm.cancel}>{leaving ? "Stay" : "Keep"}</Button>
        </form>
      </li>
    );
  }
  return (
    <li className={MEMBER_ROW}>
      <span aria-hidden="true" className={`${MEMBER_BADGE} bg-ink text-[15px] font-bold text-white`}>{name.slice(0, 2)}</span>
      <span className="min-w-0 flex-1 break-words">
        {name}
        {isYou && <>, that’s you</>}
        {isOwner && <span className="text-ink-2"> (owner)</span>}
      </span>
      {canAct && (
        <Button ref={opener} kind="text" onClick={() => { setStaleError(true); confirm.ask(); }} aria-label={leaving ? `Leave ${groupName}` : `Remove ${name}`}>
          {leaving ? "Leave" : "Remove"}
        </Button>
      )}
    </li>
  );
}
