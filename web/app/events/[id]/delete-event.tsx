"use client";
// "Delete event" for group owners (task 1.6j). Opens in place: it names how many photos go and needs the event
// name typed. The button stays disabled until it matches; the server checks the name again.
import { useEffect, useRef, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { namesMatch } from "@/lib/event-delete";

export function DeleteEvent({ title, photoCount, action }: {
  title: string; photoCount: number; action: (form: FormData) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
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
  const close = () => { setOpen(false); setTyped(""); requestAnimationFrame(() => opener.current?.focus()); };
  const photos = photoCount === 0 ? "It has no photos." : `All ${photoCount} ${photoCount === 1 ? "photo" : "photos"} go with it, with their thumbnails and zips.`;

  if (!open) {
    return (
      <button ref={opener} type="button" onClick={() => setOpen(true)}
        className="min-h-11 self-start font-semibold text-pen underline underline-offset-4">
        Delete event
      </button>
    );
  }
  return (
    <section ref={panel} aria-labelledby="delete-event-heading"
      className="flex max-w-xl scroll-mb-[calc(130px+env(safe-area-inset-bottom))] flex-col gap-3 border-2 border-pen p-4 lg:scroll-mb-6"
      onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <h2 id="delete-event-heading" className="text-2xl font-bold">Delete this event?</h2>
      <p>This deletes “{title}” for everyone in the group. {photos} It can’t be undone.</p>
      <form action={action} className="flex flex-col gap-3">
        <label htmlFor="delete-event-confirm" className="font-semibold">Type the event name to confirm</label>
        <input ref={field} id="delete-event-confirm" name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)}
          autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={200}
          className="h-12 w-full border-2 border-ink bg-white px-3 text-[17px]" />
        <div className="flex flex-wrap gap-2">
          <SubmitButton disabled={!namesMatch(typed, title)} className="btn btn-primary">Delete event</SubmitButton>
          <button type="button" onClick={close} className="btn btn-secondary">Keep it</button>
        </div>
      </form>
    </section>
  );
}
