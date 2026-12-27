"use client";
// The person filter in the browser (1.8qa). The page used to reload from the server on every "Photos by" tap (a second
// or two on a phone: fresh links for every photo). The phone already has every photo, so a tap now only changes the
// address (history.pushState, which Next keeps in step with useSearchParams), and the grid, the download button and
// the squares follow it at once. Back and Forward work the same way; a reload or a shared link still renders on the
// server, which validates ?by= exactly as here (parseBy).
import { useSearchParams } from "next/navigation";
import { parseBy, eventPath } from "@/lib/selection";

/** The uploader shown, or null for Everyone. */
export function useFilter(userId: string, uploaderIds: string[]): string | null {
  return parseBy(useSearchParams().get("by"), userId, uploaderIds);
}

/**
 * Show another person without a server round trip. Returns false (let the link navigate normally) when the address
 * holds anything besides ?by= (a selection zip's state or an error banner, which are server state and should clear),
 * or when the tap opens a new tab.
 */
export function showFilter(e: React.MouseEvent, eventId: string, by: string | null): boolean {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const params = new URLSearchParams(window.location.search);
  params.delete("by");
  if (params.size > 0) return false;
  e.preventDefault();
  const next = eventPath(eventId, by);
  if (next !== window.location.pathname + window.location.search) window.history.pushState(null, "", next);
  return true;
}
