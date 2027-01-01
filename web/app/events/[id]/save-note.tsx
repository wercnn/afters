"use client";
// A problem with saving to a phone (1.8yc, ADR-0024): a short line on the Select row, left of Select, never inside the
// button, so the bottom bar keeps its size. The button (save-to-phone.tsx) publishes it here; the grid shows it.
import { useSyncExternalStore } from "react";
import { Message } from "@/components/message";

type Note = { text: string; kind: "error" | "note" } | null;
let note: Note = null;
let lingering = false; // a line that should outlast the button that made it (its Select mode ended)
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function publishSaveNote(next: NonNullable<Note>, lingerMs = 0) {
  clearTimeout(timer);
  note = next;
  lingering = lingerMs > 0;
  if (lingering) timer = setTimeout(() => { note = null; lingering = false; emit(); }, lingerMs);
  emit();
}

/** Remove the line; with `keepLingering` a line that was meant to outlast its button stays. */
export function clearSaveNote(keepLingering = false) {
  if (note === null || (keepLingering && lingering)) return;
  clearTimeout(timer);
  note = null;
  lingering = false;
  emit();
}

export function SaveNote() {
  const n = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => note, () => null);
  if (!n) return null;
  return <Message kind={n.kind} className="min-w-0 flex-1 basis-0 text-sm leading-tight">{n.text}</Message>;
}
