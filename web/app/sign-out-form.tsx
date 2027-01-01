"use client";
// The inside of the "you" menu (1.8yg): your name and email, then "Change name" and "Sign out". Sign out is a plain form POST to /api/signout (not a server action, not router navigation):
// the answer is a redirect, so the browser loads /signin from scratch and nothing of the old page can stay on screen.
// Uploads still running? The first tap only warns; a second tap within 4 s signs out anyway.
import { useEffect, useState } from "react";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/confirm";
import { Message } from "@/components/message";
import { useUploadsInProgress } from "@/lib/upload-activity";
import { DISPLAY_NAME_MAX } from "@/lib/edit-rules";
import { updateMyName } from "./edit-actions";
import { EditForm, useEditing } from "./edit-form";

const WARN_MS = 4000;

export function YouPanel({ displayName, email }: { displayName: string; email: string }) {
  const uploading = useUploadsInProgress() > 0;
  const confirm = useConfirm({ timeoutMs: WARN_MS });
  const warned = confirm.armed !== null;
  const { reset } = confirm;
  const [sent, setSent] = useState(false);
  const warning = warned && uploading;
  const edit = useEditing();

  // A page restored from the back/forward cache keeps its state: make the button usable again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) { setSent(false); reset(); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [reset]);
  // Uploads finished meanwhile: back to the plain label (state adjusted while rendering, as React documents).
  if (warned && !uploading) reset();

  if (edit.editing) {
    return <EditForm action={updateMyName} onDone={() => edit.close(true)} onCancel={() => edit.close()}
      fields={[{ name: "name", label: "Your name", value: displayName, max: DISPLAY_NAME_MAX }]} />;
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-col border-b border-rule pb-2">
        <span className="truncate font-bold">{displayName || "Someone"}</span>
        <span className="truncate text-ink-2">{email}</span>
      </div>
      {edit.saved && <Message kind="hidden">Saved</Message>}
      <Button kind="text" className="self-start px-1" autoFocus={edit.refocus} onClick={edit.open}>Change name</Button>
      <form method="post" action="/api/signout" onSubmit={(e) => {
        if (sent) return e.preventDefault(); // double tap: one request
        if (uploading && !warned) { e.preventDefault(); confirm.ask(); return; }
        setSent(true);
      }}>
        <Button kind="text" className="px-1 text-left" type="submit" aria-disabled={sent}>
          {warning ? "Uploads still running. Sign out anyway?" : "Sign out"}
        </Button>
      </form>
    </div>
  );
}
