"use client";
// Thumbnail grid with lightbox and retry. Thumbnails are presigned on the server (see docs/architecture.md,
// "Viewing and downloading"). While anything is processing, the page re-fetches every 3 s.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { FilmStrip } from "@/components/film-strip";
import { frameNumbers, newestFirst } from "@/lib/frames";

export type GridPhoto = { id: string; status: string; name: string | null; thumbUrl: string | null; createdAt: string; processingSince: string | null; uploaderId: string; uploaderName: string };

export type ZipState = { state: "none" | "preparing" | "failed" } | { state: "ready"; at: string };

const REFRESH_MS = 3000;
const STUCK_AFTER_MS = 2 * 60 * 1000; // show "Stuck?" only after this long in processing (ADR-0017)

// Disabled while its form is submitting, so a double click sends one request.
export function SubmitButton({ className, children }: { className: string; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button disabled={pending} className={`${className} disabled:opacity-50`}>{children}</button>;
}

const tile = "relative flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-center";
const whiteBtn = "min-h-11 bg-white px-3 text-sm font-semibold text-ink";

export function Grid({ photos, groupName, retry, zip, currentUserId, deletePhoto }: {
  photos: GridPhoto[]; groupName: string; retry: (photoId: string) => Promise<void>;
  zip: ZipState;
  currentUserId: string; deletePhoto: (photoId: string) => Promise<void>;
}) {
  const router = useRouter();
  const numbers = frameNumbers(photos);
  const shown = newestFirst(photos);
  const [openRaw, setOpenRaw] = useState<GridPhoto | null>(null);
  // If the open photo was deleted (the page re-rendered without it), the lightbox closes by itself.
  const open = openRaw && photos.some((p) => p.id === openRaw.id) ? openRaw : null;
  const setOpen = (p: GridPhoto | null) => { setOpenRaw(p); setConfirming(false); };
  const [confirming, setConfirming] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  // null until mounted, so the server render and the first client render agree (no "Stuck?" yet).
  const [now, setNow] = useState<number | null>(null);
  const busy = photos.some((p) => p.status === "processing") || zip.state === "preparing";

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
    <section aria-label="Photos">
      {photos.length === 0 ? (
        <div className="flex flex-col gap-4">
          <FilmStrip blank={3} />
          <h2 className="text-[32px] font-bold leading-tight">Nobody’s developed this one</h2>
          <p className="text-ink-2">Upload the first photos and everyone in {groupName} can add theirs.</p>
        </div>
      ) : (
        <FilmStrip frames={shown.map((p) => ({
          key: p.id,
          number: numbers.get(p.id),
          children: (
            <div data-status={p.status} className="h-full w-full">
              {p.status === "ready" && p.thumbUrl ? (
                <button type="button" className="h-full w-full" onClick={() => setOpen(p)}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL; no image optimizer for it */}
                  <img src={p.thumbUrl} alt={`${p.name ?? "Photo"}, by ${p.uploaderName}`} className="h-full w-full object-cover" />
                </button>
              ) : p.status === "failed" ? (
                <form action={retry.bind(null, p.id)} className={tile}>
                  <svg aria-hidden="true" viewBox="0 0 100 60" className="pointer-events-none absolute inset-1 h-[calc(100%-8px)] w-[calc(100%-8px)] text-pen" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                    <path d="M52 5C25 3 6 14 6 30c0 17 22 26 46 25 26-1 43-12 41-28C91 13 70 4 40 8" vectorEffect="non-scaling-stroke" />
                  </svg>
                  <p className="relative text-sm font-semibold text-white">Failed</p>
                  <SubmitButton className={whiteBtn}>Retry</SubmitButton>
                </form>
              ) : (
                <div className={tile}>
                  {now !== null && now - new Date(p.processingSince ?? p.createdAt).getTime() > STUCK_AFTER_MS ? (
                    <>
                      <p className="text-sm text-white">Taking a while</p>
                      <form action={retry.bind(null, p.id)}>
                        <SubmitButton className={whiteBtn}>Stuck?<span className="sr-only"> Retry</span></SubmitButton>
                      </form>
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none rounded-full border-2 border-white/30 border-t-white" />
                      <p className="text-sm text-white">Processing</p>
                    </>
                  )}
                </div>
              )}
            </div>
          ),
        }))} />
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
