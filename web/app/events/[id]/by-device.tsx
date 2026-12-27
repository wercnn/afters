"use client";
// The one place the event page asks "phone or computer?" for saving (1.8w, ADR-0023). Before hydration the page can't
// know the device, so it falls back to width (as before 1.8w); once hydrated the device decides, so a sideways iPad
// gets the share sheet and a narrow laptop window the computer download. Both sides stay mounted (one hidden), so
// nothing remounts when the guess is corrected.
import { useSyncExternalStore, type ReactNode } from "react";
import { saveMethodFor, type SaveMethod } from "@/lib/device";

const noop = () => () => {};
const read = () => saveMethodFor({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0 });

/** This device's save method, or null before hydration. */
export function useSaveMethod(): SaveMethod | null {
  return useSyncExternalStore(noop, read, () => null);
}

export function ByDevice({ phone, computer }: { phone: ReactNode; computer: ReactNode }) {
  const m = useSaveMethod();
  return (
    <>
      <div className={m === null ? "contents lg:hidden" : m === "computer" ? "hidden" : "contents"}>{phone}</div>
      <div className={m === null ? "contents max-lg:hidden" : m === "computer" ? "contents" : "hidden"}>{computer}</div>
    </>
  );
}
