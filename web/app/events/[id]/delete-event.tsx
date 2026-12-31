"use client";
// "Delete event" for group owners (task 1.6j). Opens in place: it names how many photos go and needs the event
// name typed. The button stays disabled until it matches; the server checks the name again.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/button";
import { KeepItButton, useConfirm } from "@/components/confirm";
import { SubmitButton } from "@/components/submit-button";
import { namesMatch } from "@/lib/event-delete";

export function DeleteEvent({ title, photoCount, action }: {
  title: string; photoCount: number; action: (form: FormData) => Promise<void>;
}) {
  const confirm = useConfirm({ returnFocus: () => opener.current });
  const open = confirm.armed !== null;
  const [typed, setTyped] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  // Bring the whole panel into view above the phone's bottom bar (scroll-margin), then focus the field.
  useEffect(() => {
    if (!open) return;
    field.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "end", behavior: "instant" });
  }, [open]);
  const close = () => { confirm.cancel(); setTyped(""); };
  const photos = photoCount === 0 ? "It has no photos." : `All ${photoCount} ${photoCount === 1 ? "photo" : "photos"} go with it, with their thumbnails and zips.`;

  if (!open) {
    return (
      <Button kind="danger" ref={opener} onClick={() => confirm.ask()} className="self-start">
        Delete event
      </Button>
    );
  }
  return (
    <section ref={panel} aria-labelledby="delete-event-heading"
      className="flex max-w-xl scroll-mb-[calc(var(--event-bar-h,140px)+16px)] flex-col gap-3 border-2 border-pen p-4 lg:scroll-mb-6"
      onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <h2 id="delete-event-heading" className="text-2xl font-bold">Delete this event?</h2>
      <p>This deletes “{title}” for everyone in the group. {photos} It can’t be undone.</p>
      <form action={action} className="flex flex-col gap-3">
        <label htmlFor="delete-event-confirm" className="font-semibold">Type the event name to confirm</label>
        <input ref={field} id="delete-event-confirm" name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)}
          autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={200}
          className="h-12 w-full border-2 border-ink bg-white px-3 text-[17px]" />
        <div className="flex flex-wrap gap-2">
          <SubmitButton kind="main" disabled={!namesMatch(typed, title)}>Delete event</SubmitButton>
          <KeepItButton kind="secondary" onClick={close} />
        </div>
      </form>
    </section>
  );
}
