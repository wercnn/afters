"use client";
// "Signed in as <name>", and under it "Change name" (left) and "Sign out" (right). A plain form POST to /api/signout (not a server action, not router navigation):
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

export function SignOutRow({ displayName }: { displayName: string }) {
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
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-ink-2">Signed in as {displayName || "Someone"}</span>
        {edit.saved && <Message kind="hidden">Saved</Message>}
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button kind="text" className="px-1" autoFocus={edit.refocus} onClick={edit.open}>Change name</Button>
        <form method="post" action="/api/signout" className="shrink-0" onSubmit={(e) => {
          if (sent) return e.preventDefault(); // double tap: one request
          if (uploading && !warned) { e.preventDefault(); confirm.ask(); return; }
          setSent(true);
        }}>
          <Button kind="text" className="px-1" type="submit" aria-disabled={sent}>
            {warning ? "Uploads still running. Sign out anyway?" : "Sign out"}
          </Button>
        </form>
      </div>
    </div>
  );
}
