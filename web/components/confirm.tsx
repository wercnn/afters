"use client";
// The shared part of the "are you sure" flows (docs/design.md, "Confirmations"): delete photo, delete event and the
// sign-out warning. `useConfirm` owns the asking state, an optional timeout, and putting focus back on the control that
// asked once the user backs out. Each screen keeps its own words and layout; `KeepItButton` is the shared "Keep it".
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, type ButtonKind } from "@/components/button";

export function useConfirm<K = true>({ timeoutMs, returnFocus }: {
  timeoutMs?: number;
  // The control to focus after cancel(); it is looked up after the screen has re-rendered.
  returnFocus?: () => HTMLElement | null | undefined;
} = {}) {
  const [armed, setArmed] = useState<K | null>(null);
  const backedOut = useRef(false);
  const focusRef = useRef(returnFocus);
  useEffect(() => { focusRef.current = returnFocus; });

  // Back out on purpose: ask nothing more, and hand focus back (only after this, not when the state resets otherwise).
  const cancel = useCallback(() => { backedOut.current = true; setArmed(null); }, []);
  // Drop the question without moving focus (timeout, or the reason for asking went away).
  const reset = useCallback(() => setArmed(null), []);
  const ask = useCallback((key: K = true as K) => setArmed(key), []);

  useEffect(() => {
    if (armed !== null || !backedOut.current) return;
    backedOut.current = false;
    focusRef.current?.()?.focus();
  }, [armed]);
  useEffect(() => {
    if (armed === null || !timeoutMs) return;
    const t = setTimeout(() => setArmed(null), timeoutMs);
    return () => clearTimeout(t);
  }, [armed, timeoutMs]);

  return { armed, ask, cancel, reset };
}

export function KeepItButton({ kind, onClick }: { kind: ButtonKind; onClick: () => void }) {
  return <Button kind={kind} onClick={onClick}>Keep it</Button>;
}
