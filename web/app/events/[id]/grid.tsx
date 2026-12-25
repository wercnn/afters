"use client";
// Thumbnail grid with lightbox and retry. Thumbnails are presigned on the server (see docs/architecture.md,
// "Viewing and downloading"). While anything is processing, the page re-fetches every 3 s.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

export type GridPhoto = { id: string; status: string; name: string | null; thumbUrl: string | null; createdAt: string; processingSince: string | null; uploaderId: string; uploaderName: string };

export type ZipState = { state: "none" | "preparing" | "failed" } | { state: "ready"; at: string };

const REFRESH_MS = 3000;
const STUCK_AFTER_MS = 2 * 60 * 1000; // show "Stuck? Retry" only after this long in processing (ADR-0017)

// Disabled while its form is submitting, so a double click sends one request.
function SubmitButton({ className, children }: { className: string; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button disabled={pending} className={`${className} disabled:opacity-50`}>{children}</button>;
}

export function Grid({ photos, retry, zip, requestZip, eventId, currentUserId, deletePhoto }: {
  photos: GridPhoto[]; retry: (photoId: string) => Promise<void>;
  zip: ZipState; requestZip: () => Promise<void>; eventId: string;
  currentUserId: string; deletePhoto: (photoId: string) => Promise<void>;
}) {
  const router = useRouter();
  const [openRaw, setOpenRaw] = useState<GridPhoto | null>(null);
  // If the open photo was deleted (the page re-rendered without it), the lightbox closes by itself.
  const open = openRaw && photos.some((p) => p.id === openRaw.id) ? openRaw : null;
  const setOpen = (p: GridPhoto | null) => { setOpenRaw(p); setConfirming(false); };
  const [confirming, setConfirming] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  // null until mounted, so the server render and the first client render agree (no "Stuck?" yet).
  const [now, setNow] = useState<number | null>(null);
  const busy = photos.some((p) => p.status === "processing") || zip.state === "preparing";
  const hasReady = photos.some((p) => p.status === "ready");

  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(t);
  }, [busy]);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => { router.refresh(); setNow(Date.now()); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [busy, router]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <section aria-labelledby="photos">
      <h2 id="photos" className="mb-2 font-medium">Photos</h2>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {!hasReady ? (
          <p className="text-ink-2">Nothing to download yet</p>
        ) : zip.state === "preparing" ? (
          <p role="status" className="text-ink-2">Preparing zip…</p>
        ) : zip.state === "ready" ? (
          <>
            <a href={`/api/events/${eventId}/zip`} className="btn btn-primary">Download all (zip)</a>
            <form action={requestZip}><SubmitButton className="min-h-11 text-sm underline">Make a new zip</SubmitButton></form>
          </>
        ) : zip.state === "failed" ? (
          <>
            <p role="alert" className="text-red-text">Couldn&apos;t build the zip.</p>
            <form action={requestZip}><SubmitButton className="btn btn-primary">Try again</SubmitButton></form>
          </>
        ) : (
          <form action={requestZip}><SubmitButton className="btn btn-primary">Download all</SubmitButton></form>
        )}
      </div>
      {photos.length === 0 ? (
        <p className="text-ink-2">No photos yet. Add the first ones above.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-3 md:grid-cols-4">
          {photos.map((p) => (
            <li key={p.id} data-status={p.status} className="flex flex-col gap-1">
              <div className="aspect-square overflow-hidden bg-frame">
              {p.status === "ready" && p.thumbUrl ? (
                <button type="button" className="h-full w-full" onClick={() => setOpen(p)}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL; no image optimizer for it */}
                  <img src={p.thumbUrl} alt={p.name ?? "Photo"} className="h-full w-full object-cover" />
                </button>
              ) : p.status === "failed" ? (
                <form action={retry.bind(null, p.id)} className="flex h-full flex-col items-center justify-center gap-2 p-2 text-center text-sm">
                  <p>Couldn&apos;t process this photo</p>
                  <SubmitButton className="btn btn-primary">Retry</SubmitButton>
                </form>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-2 text-center text-sm text-white">
                  <p>Processing…</p>
                  {now !== null && now - new Date(p.processingSince ?? p.createdAt).getTime() > STUCK_AFTER_MS && (
                    <form action={retry.bind(null, p.id)}>
                      <SubmitButton className="min-h-11 text-xs underline">Stuck? Retry</SubmitButton>
                    </form>
                  )}
                </div>
              )}
              </div>
              <p className="truncate text-xs text-ink-2">by {p.uploaderName}</p>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-10 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-black/80 p-4"
          onClick={(e) => e.target === e.currentTarget && setOpen(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL */}
          <img src={open.thumbUrl!} alt={open.name ?? "Photo"} className="max-h-[65vh] max-w-full object-contain" />
          <p className="text-sm text-white">by {open.uploaderName}</p>
          <div className="flex flex-wrap justify-center gap-3">
            <a href={`/api/photos/${open.id}/download`} className="btn bg-white text-ink">Download original</a>
            {open.uploaderId === currentUserId && (
              confirming ? (
                <form action={deletePhoto.bind(null, open.id)}>
                  <button className="btn btn-primary">Really delete?</button>
                </form>
              ) : (
                <button type="button" className="btn bg-white text-red-text" onClick={() => setConfirming(true)}>Delete photo</button>
              )
            )}
            <button ref={closeRef} type="button" className="btn bg-white text-ink" onClick={() => setOpen(null)}>Close</button>
          </div>
        </div>
      )}
    </section>
  );
}
