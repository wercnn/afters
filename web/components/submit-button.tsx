"use client";
// A submit button that is disabled while its form is submitting, so a double tap sends one request
// (ADR-0017). Use it for every form that creates or changes something.
import { useFormStatus } from "react-dom";

export function SubmitButton({ className, children, autoFocus }: { className: string; children: React.ReactNode; autoFocus?: boolean }) {
  const { pending } = useFormStatus();
  return <button disabled={pending} aria-disabled={pending} autoFocus={autoFocus} className={`${className} disabled:opacity-50`}>{children}</button>;
}
