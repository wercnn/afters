"use client";
// An error message from `?error=…`. It is shown once: on every render where it is present (so failing the same action twice clears it again) the param is removed from the address bar
// (path and other params kept), so a reload or Back doesn't show it again. The message stays until the next navigation.
import { useEffect } from "react";

function useClearParam(name: string) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(name)) return;
    url.searchParams.delete(name);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  });
}

export function ErrorBanner({ children, id }: { children: React.ReactNode; id?: string }) {
  useClearParam("error");
  return <p id={id} role="alert" className="text-red-text">{children}</p>;
}

/** A success message from `?done=…`, shown once in the same way (e.g. "Event deleted" after 1.6j). */
export function DoneBanner({ children }: { children: React.ReactNode }) {
  useClearParam("done");
  return <p role="status" className="border-l-4 border-ink bg-table-2 px-3 py-2 font-semibold">{children}</p>;
}
