"use client";
// "Signed in as <name> . Sign out". A plain form POST to /api/signout (not a server action, not router navigation):
// the answer is a redirect, so the browser loads /signin from scratch and nothing of the old page can stay on screen.
// Uploads still running? The first tap only warns; a second tap within 4 s signs out anyway.
import { useEffect, useState } from "react";
import { useUploadsInProgress } from "@/lib/upload-activity";

const WARN_MS = 4000;

export function SignOutRow({ displayName }: { displayName: string }) {
  const uploading = useUploadsInProgress() > 0;
  const [warned, setWarned] = useState(false);
  const [sent, setSent] = useState(false);
  const warning = warned && uploading;

  // A page restored from the back/forward cache keeps its state: make the button usable again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) { setSent(false); setWarned(false); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  useEffect(() => {
    if (!warned) return;
    const t = setTimeout(() => setWarned(false), WARN_MS);
    return () => clearTimeout(t);
  }, [warned]);
  // Uploads finished meanwhile: back to the plain label (state adjusted while rendering, as React documents).
  if (warned && !uploading) setWarned(false);

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="min-w-0 truncate text-ink-2">Signed in as {displayName}</span>
      <form method="post" action="/api/signout" className="shrink-0" onSubmit={(e) => {
        if (sent) return e.preventDefault(); // double tap: one request
        if (uploading && !warned) { e.preventDefault(); setWarned(true); return; }
        setSent(true);
      }}>
        <button type="submit" aria-disabled={sent} className="min-h-11 text-right font-medium underline underline-offset-4 aria-disabled:opacity-50">
          {warning ? "Uploads still running. Sign out anyway?" : "Sign out"}
        </button>
      </form>
    </div>
  );
}
