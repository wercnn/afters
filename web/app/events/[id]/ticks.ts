"use client";
// Select mode and the photos ticked in it, shared between the grid (which ticks them) and the action bar (whose one download
// button follows them, ADR-0024). Nothing ticked when not selecting. The grid owns the real state and publishes it here.
import { useSyncExternalStore } from "react";

const NONE: string[] = [];
type State = { selecting: boolean; ids: string[] };
const IDLE: State = { selecting: false, ids: NONE };
let state = IDLE;
const subs = new Set<() => void>();

export function publishTicks(selecting: boolean, ids: string[]) {
  const next = ids.length === 0 ? NONE : ids;
  if (selecting === state.selecting && (next === state.ids || (next.length === state.ids.length && next.every((id, i) => id === state.ids[i])))) return;
  state = !selecting && next === NONE ? IDLE : { selecting, ids: next };
  subs.forEach((f) => f());
}

// After a finished download of ticked photos the button asks the grid to end Select mode (owner, 1 Jan): the grid listens here.
let endHandler: (() => void) | null = null;
export function onEndSelecting(f: () => void) { endHandler = f; return () => { if (endHandler === f) endHandler = null; }; }
export function endSelecting() { endHandler?.(); }

export function useTicks(): State {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => IDLE);
}
