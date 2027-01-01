"use client";
// "Delete group" for the group's owner (task 1.8yhd). Opens in place like Delete event: it names how many events and photos
// go and needs the group's name typed. The button stays disabled until it matches; the server checks the name again.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/button";
import { KeepItButton, useConfirm } from "@/components/confirm";
import { SubmitButton } from "@/components/submit-button";
import { namesMatch } from "@/lib/event-delete";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function DeleteGroup({ name, eventCount, photoCount, action }: {
  name: string; eventCount: number; photoCount: number; action: (form: FormData) => Promise<void>;
}) {
  const confirm = useConfirm({ returnFocus: () => opener.current });
  const open = confirm.armed !== null;
  const [typed, setTyped] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    field.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "end", behavior: "instant" });
  }, [open]);
  const close = () => { confirm.cancel(); setTyped(""); };

  if (!open) {
    return <Button kind="danger" ref={opener} onClick={() => confirm.ask()} className="self-start">Delete group</Button>;
  }
  return (
    <section ref={panel} aria-labelledby="delete-group-heading"
      className="flex max-w-xl scroll-mb-6 flex-col gap-3 border-2 border-pen p-4"
      onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <h2 id="delete-group-heading" className="text-2xl font-bold">Delete this group?</h2>
      <p>This deletes “{name}” for everyone: {plural(eventCount, "event", "events")} and {plural(photoCount, "photo", "photos")}. It can’t be undone.</p>
      <form action={action} className="flex flex-col gap-3">
        <label htmlFor="delete-group-confirm" className="font-semibold">Type the group name to confirm</label>
        <input ref={field} id="delete-group-confirm" name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)}
          autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={200}
          className="h-12 w-full border-2 border-ink bg-white px-3 text-[17px]" />
        <div className="flex flex-wrap gap-2">
          <SubmitButton kind="main" disabled={!namesMatch(typed, name)}>Delete group</SubmitButton>
          <KeepItButton kind="secondary" onClick={close} />
        </div>
      </form>
    </section>
  );
}
