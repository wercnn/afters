"use client";
// A submit button that is disabled while its form is submitting, so a double tap sends one request
// (ADR-0017). Use it for every form that creates or changes something. Give it a `kind` (components/button.tsx);
// `className` is then for layout only. Without a `kind`, `className` is the whole look (event pages, until they move).
import { useFormStatus } from "react-dom";
import { buttonClass, type ButtonKind } from "@/components/button";

export function SubmitButton({ kind, className, children, autoFocus, disabled = false }: {
  kind?: ButtonKind; className?: string; children: React.ReactNode; autoFocus?: boolean; disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  const off = pending || disabled;
  const cls = kind ? buttonClass(kind, className) : className;
  return <button disabled={off} aria-disabled={off} autoFocus={autoFocus} className={`${cls} disabled:opacity-50`}>{children}</button>;
}
