// How many files are still hashing, waiting or uploading. The uploader sets it; Sign out reads it to warn first.
// A tiny module-level store (useSyncExternalStore), so the menu and the uploader need no shared parent.
import { useSyncExternalStore } from "react";

let active = 0;
const listeners = new Set<() => void>();

export const getUploadsInProgress = () => active;

export function setUploadsInProgress(n: number) {
  if (n === active) return;
  active = n;
  listeners.forEach((l) => l());
}

export function subscribeUploads(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export const useUploadsInProgress = () => useSyncExternalStore(subscribeUploads, getUploadsInProgress, () => 0);
