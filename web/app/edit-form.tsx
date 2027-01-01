"use client";
// Shared by the "Edit" links (1.8yda): `useEditing` keeps open/closed, the 3-second "✓ Saved" and focus back on Edit;
// `EditForm` is the small form (stacked, or with `headingClass`: the name at the title's size and the rest on one row, so opening it moves nothing). Escape = Cancel. Fields are controlled, so a failed save keeps what was typed.
import { useActionState, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/button";
import { Message } from "@/components/message";
import { SubmitButton } from "@/components/submit-button";
import { FIELD, FIELD_INLINE } from "@/lib/layout";
import { showCount, trimmedLength } from "@/lib/edit-rules";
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

export type EditField = { name: string; label: string; value: string; type?: "text" | "date"; max?: number; range?: { min: string; max: string } };

// The count shows only in the last 10 characters, on the trimmed text (as the server counts).
function Count({ length, max }: { length: number; max: number }) {
  if (!showCount(length, max)) return null;
  return <span className={`text-sm ${length > max ? "font-bold text-red-text" : "text-ink-2"}`} aria-hidden="true">{length}/{max}</span>;
}

// The name at the title's size: a textarea (a long title wraps like the h1 does), grown to fit; Enter saves.
function TitleInput({ id, field, value, onChange, autoFocus, className, describedBy, invalid }: {
  id: string; field: EditField; value: string; onChange: (v: string) => void; autoFocus: boolean; className: string; describedBy?: string; invalid: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [value]);
  return (
    <textarea ref={ref} id={id} name={field.name} required rows={1} value={value} autoFocus={autoFocus} autoComplete="off"
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.form?.querySelector<HTMLButtonElement>("button[type=submit]")?.click(); // a disabled Save ignores it
      }}
      className={`-mx-1.5 -my-1.5 block w-[calc(100%+12px)] max-w-none resize-none overflow-hidden break-words border-2 border-ink bg-white px-1 py-1 ${className}`}
      maxLength={field.max && field.max * 4} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
  );
}

// `mode`: "stacked" (label above, count beside it), "title" (the big name field, label hidden), "row" (on the buttons' row, label hidden).
function Field({ field, value, onChange, autoFocus, mode, titleClass }: {
  field: EditField; value: string; onChange: (v: string) => void; autoFocus: boolean; mode: "stacked" | "title" | "row"; titleClass: string;
}) {
  const id = useId();
  const hint = useId();
  const length = trimmedLength(value);
  const over = !!field.max && length > field.max;
  const describedBy = field.max ? hint : undefined;
  return (
    <div className="flex flex-col gap-1">
      {mode === "stacked" ? (
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className="font-semibold">{field.label}</label>
          {field.max && <Count length={length} max={field.max} />}
        </div>
      ) : (
        <label htmlFor={id} className="sr-only">{field.label}</label>
      )}
      {field.max && <span id={hint} className="sr-only">Up to {field.max} characters</span>}
      {mode === "title" ? (
        <TitleInput id={id} field={field} value={value} onChange={onChange} autoFocus={autoFocus} className={titleClass} describedBy={describedBy} invalid={over} />
      ) : (
        <input id={id} name={field.name} type={field.type ?? "text"} required value={value} autoFocus={autoFocus}
          autoComplete="off" onChange={(e) => onChange(e.target.value)} className={mode === "row" ? FIELD_INLINE : FIELD}
          maxLength={field.max && field.max * 4} aria-invalid={over || undefined} aria-describedby={describedBy} min={field.range?.min} max={field.range?.max} />
      )}
    </div>
  );
}

export function EditForm({ action, fields, onDone, onCancel, headingClass, className }: {
  action: (prev: EditResult, form: FormData) => Promise<EditResult>;
  fields: EditField[]; onDone: () => void; onCancel: () => void;
  className?: string; // layout only, e.g. the menu's flex-1
  headingClass?: string; // the first field is then the page's title (this text size and weight); the other fields sit on the buttons' row
}) {
  const [state, formAction] = useActionState(action, null);
  const [values, setValues] = useState(() => fields.map((f) => f.value));
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => { if (state?.ok) done.current(); }, [state]);
  // A refused save: Save was disabled while sending, so focus can have dropped out of the form, where Escape (Cancel)
  // no longer reaches it. Put it back in the first field, so the keyboard user can fix the value or press Escape.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state && !state.ok && !formRef.current?.contains(document.activeElement)) formRef.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, [state]);
  const lengths = values.map(trimmedLength);
  const tooLong = fields.some((f, i) => !!f.max && lengths[i] > f.max);
  const heading = headingClass !== undefined;
  const field = (f: EditField, i: number) => (
    <Field key={f.name} field={f} value={values[i]} autoFocus={i === 0} titleClass={headingClass ?? ""}
      mode={!heading ? "stacked" : i === 0 ? "title" : "row"}
      onChange={(v) => setValues((all) => all.map((old, j) => (j === i ? v : old)))} />
  );
  const error = state && !state.ok && <Message kind="error">{state.message}</Message>;
  return (
    <form ref={formRef} action={formAction} className={`flex flex-col ${heading ? "-mb-1 gap-4" : "gap-3"} ${className ?? ""}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      {heading ? field(fields[0], 0) : fields.map(field)}
      {!heading && error}
      {/* With a title field, this row takes the place of the date row: its height is the same, so nothing below moves. */}
      <div className={`flex items-center gap-3 ${heading ? "-my-0.5 flex-wrap" : ""}`}>
        {heading && fields.slice(1).map((f, i) => field(f, i + 1))}
        <SubmitButton kind="main" disabled={tooLong}>Save</SubmitButton>
        <Button kind="underlined" onClick={onCancel}>Cancel</Button>
        {heading && fields.map((f, i) => f.max ? <span key={f.name} className="ml-auto"><Count length={lengths[i]} max={f.max} /></span> : null)}
      </div>
      {heading && error}
    </form>
  );
}
