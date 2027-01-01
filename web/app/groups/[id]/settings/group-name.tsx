"use client";
// The group's name on the settings page, with a quiet "Edit" link for the owner only. Editing swaps the name for the form in place.
import { useEffect, useRef } from "react";
import { Button } from "@/components/button";
import { Message } from "@/components/message";
import { EditForm, useEditing } from "../../../edit-form";
import { updateGroupName } from "../../../edit-actions";
import { GROUP_NAME_MAX } from "@/lib/edit-rules";

export function GroupName({ groupId, name, canEdit }: { groupId: string; name: string; canEdit: boolean }) {
  const edit = useEditing();
  const editLink = useRef<HTMLButtonElement>(null);
  // Focus goes back to Edit after Save or Cancel (after "Saved" has gone, if it covers the link).
  useEffect(() => {
    if (edit.refocus && !edit.editing && !edit.saved && document.activeElement === document.body) editLink.current?.focus();
  }, [edit.refocus, edit.editing, edit.saved]);
  if (edit.editing) {
    return (
      <EditForm action={updateGroupName.bind(null, groupId)} onDone={() => edit.close(true)} onCancel={() => edit.close()}
        fields={[{ name: "name", label: "Group name", value: name, max: GROUP_NAME_MAX }]} />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p data-testid="group-name" className="min-w-0 break-words text-2xl font-semibold">{name}</p>
      {canEdit && (
        <span className="inline-grid">
          <Button ref={editLink} kind="text" onClick={edit.open} aria-label="Edit group name"
            className={`col-start-1 row-start-1 justify-self-start ${edit.saved ? "invisible" : ""}`}>Edit</Button>
          {edit.saved && <Message kind="saved" as="div" className="col-start-1 row-start-1 flex min-h-11 items-center justify-self-start whitespace-nowrap">✓ Saved</Message>}
        </span>
      )}
    </div>
  );
}
