"use client";
// The one component for status and error messages (1.8xc). The look and the ARIA role come from `kind`; `className` is for layout only.
// With `clearParam`, a URL param (`?error=…`, `?done=…`) is shown once: on every render where it is present (so failing the same action twice
// clears it again) it is removed from the address bar (path and other params kept), so a reload or Back doesn't show it again.
// The message stays until the next navigation.
import { useEffect } from "react";

const KINDS = {
  error: { role: "alert", look: "text-red-text" },
  done: { role: "status", look: "border-l-4 border-ink bg-table-2 px-3 py-2 font-semibold" },
  note: { role: "status", look: "text-ink-2" },
  saved: { role: "status", look: "font-semibold" }, // "✓ Saved" after an edit, in the place the Edit link was
  hidden: { role: "status", look: "sr-only" }, // read out, not shown
  block: { role: "alert", look: "" }, // a whole "couldn't load" block (heading and text); keeps its own colours
} as const;

export type MessageKind = keyof typeof KINDS;

function useClearParam(name: string | undefined) {
  useEffect(() => {
    if (!name) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(name)) return;
    url.searchParams.delete(name);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  });
}

export function Message({ kind, id, clearParam, as: As = "p", className, children }: {
  kind: MessageKind;
  id?: string;
  clearParam?: "error" | "done";
  as?: "p" | "div";
  className?: string;
  children?: React.ReactNode;
}) {
  useClearParam(clearParam);
  const { role, look } = KINDS[kind];
  return <As id={id} role={role} className={[look, className].filter(Boolean).join(" ") || undefined}>{children}</As>;
}
