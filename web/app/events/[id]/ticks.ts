"use client";
// The photos ticked in Select mode, shared between the grid (which ticks them) and the action bar (whose one download
// button follows them, ADR-0024). Empty when not selecting. The grid owns the real state and publishes it here.
import { useSyncExternalStore } from "react";

const NONE: string[] = [];
let ticked = NONE;
const subs = new Set<() => void>();

export function publishTicks(ids: string[]) {
  const next = ids.length === 0 ? NONE : ids;
  if (next === ticked || (next.length === ticked.length && next.every((id, i) => id === ticked[i]))) return;
  ticked = next;
  subs.forEach((f) => f());
}

export function useTicks(): string[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => ticked, () => NONE);
}
