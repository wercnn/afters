"use client";
// An error message from `?error=…`. It is shown once: on every render where it is present (so failing the same action twice clears it again) the param is removed from the address bar
// (path and other params kept), so a reload or Back doesn't show it again. The message stays until the next navigation.
import { useEffect } from "react";

export function ErrorBanner({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("error")) return;
    url.searchParams.delete("error");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  });
  return <p role="alert" className="text-red-text">{children}</p>;
}
