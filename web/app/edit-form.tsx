"use client";
// The shared pieces of the "Edit" links (1.8yd): `useEditing` keeps the open/closed state, the 3-second "✓ Saved" and puts
// focus back on the Edit link; `EditForm` is the small form (labelled fields, count, Save, Cancel). Escape is the same as
// Cancel (and stops there, so it doesn't also close the phone menu). Fields are controlled, so a failed save keeps what was typed.
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/button";
import { Message } from "@/components/message";
import { SubmitButton } from "@/components/submit-button";
import { FIELD } from "@/lib/layout";
import type { EditResult } from "./edit-actions";

const SAVED_MS = 3000;

export function useEditing() {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  // After Save or Cancel the "Edit" link comes back on the page, and takes focus as it mounts (autoFocus).
  const [refocus, setRefocus] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), SAVED_MS);
    return () => clearTimeout(t);
  }, [saved]);
  const open = () => { setSaved(false); setRefocus(false); setEditing(true); };
  const close = (didSave = false) => { setRefocus(true); setEditing(false); setSaved(didSave); };
  return { editing, saved, refocus, open, close };
}

export type EditField = { name: string; label: string; value: string; type?: "text" | "date"; max?: number };

function Field({ field, value, onChange, autoFocus }: { field: EditField; value: string; onChange: (v: string) => void; autoFocus: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="font-semibold">{field.label}</label>
        {field.max && <span className="text-sm text-ink-2" aria-hidden="true">{value.length}/{field.max}</span>}
      </div>
      <input id={id} name={field.name} type={field.type ?? "text"} required maxLength={field.max} value={value} autoFocus={autoFocus}
        autoComplete="off" onChange={(e) => onChange(e.target.value)} className={FIELD} />
    </div>
  );
}

export function EditForm({ action, fields, onDone, onCancel, className }: {
  action: (prev: EditResult, form: FormData) => Promise<EditResult>;
  fields: EditField[]; onDone: () => void; onCancel: () => void; className?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  const [values, setValues] = useState(() => fields.map((f) => f.value));
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => { if (state?.ok) done.current(); }, [state]);
  return (
    <form action={formAction} className={`flex flex-col gap-3 ${className ?? ""}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      {fields.map((f, i) => (
        <Field key={f.name} field={f} value={values[i]} autoFocus={i === 0}
          onChange={(v) => setValues((all) => all.map((old, j) => (j === i ? v : old)))} />
      ))}
      {state && !state.ok && <Message kind="error">{state.message}</Message>}
      <div className="flex items-center gap-3">
        <SubmitButton kind="main">Save</SubmitButton>
        <Button kind="underlined" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
