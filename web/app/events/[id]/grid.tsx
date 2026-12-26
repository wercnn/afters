"use client";
// Thumbnail grid with viewer and retry. Thumbnails are presigned on the server (see docs/architecture.md,
// "Viewing and downloading"). While anything is processing, the page re-fetches every 3 s.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FilmStrip } from "@/components/film-strip";
import { Viewer } from "./viewer";
import { frameNumbers, newestFirst } from "@/lib/frames";
import { SubmitButton } from "@/components/submit-button";
export { SubmitButton };

export type GridPhoto = { id: string; status: string; name: string | null; thumbUrl: string | null; createdAt: string; processingSince: string | null; uploaderId: string; uploaderName: string; takenAt: string | null };

export type ZipState = { state: "none" | "preparing" | "stuck" | "failed" } | { state: "ready"; at: string; newer: number };

const REFRESH_MS = 3000;
const STUCK_AFTER_MS = 2 * 60 * 1000; // show "Stuck?" only after this long in processing (ADR-0017)


const tile = "relative flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-center";
const whiteBtn = "min-h-11 bg-white px-3 text-sm font-semibold text-ink";

export function Grid({ photos, groupName, eventTitle, retry, zip, currentUserId, deletePhoto }: {
  photos: GridPhoto[]; groupName: string; eventTitle: string; retry: (photoId: string) => Promise<void>;
  zip: ZipState;
  currentUserId: string; deletePhoto: (photoId: string) => Promise<void>;
}) {
  const router = useRouter();
  const numbers = frameNumbers(photos);
  const shown = newestFirst(photos);
  // The viewer steps through the photos that have an image, in grid order.
  const viewable = shown.filter((p) => p.status === "ready" && p.thumbUrl);
  const [openId, setOpenId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  // If the open photo was deleted (the page re-rendered without it), the viewer closes by itself.
  const openIndex = viewable.findIndex((p) => p.id === openId);
  const open = openIndex >= 0;
  // null until mounted, so the server render and the first client render agree (no "Stuck?" yet).
  const [now, setNow] = useState<number | null>(null);
  const busy = photos.some((p) => p.status === "processing") || zip.state === "preparing";

  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(t);
  }, [busy]);

  useEffect(() => {
    if (!busy) return;
    // Nothing to refresh for while the tab is hidden; catch up as soon as it is shown again.
    const tick = () => { router.refresh(); setNow(Date.now()); };
    const t = setInterval(() => { if (document.visibilityState !== "hidden") tick(); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [busy, router]);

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
                <button type="button" className="h-full w-full" onClick={(e) => { openerRef.current = e.currentTarget; setOpenId(p.id); }}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL; no image optimizer for it */}
                  <img src={p.thumbUrl} alt={`${p.name ?? "Photo"}, by ${p.uploaderName}`} className="h-full w-full object-cover" />
                </button>
              ) : p.status === "failed" ? (
                <form action={retry.bind(null, p.id)} className={tile}>
                  <svg aria-hidden="true" viewBox="0 0 100 60" className="pointer-events-none absolute inset-1 h-[calc(100%-8px)] w-[calc(100%-8px)] text-pen" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                    <path d="M52 5C25 3 6 14 6 30c0 17 22 26 46 25 26-1 43-12 41-28C91 13 70 4 40 8" vectorEffect="non-scaling-stroke" />
                  </svg>
                  <p className="relative text-sm font-semibold text-white">Failed</p>
                  <SubmitButton className={whiteBtn}>Retry<span className="sr-only"> {p.name ?? "photo"}</span></SubmitButton>
                </form>
              ) : (
                <div className={tile}>
                  {now !== null && now - new Date(p.processingSince ?? p.createdAt).getTime() > STUCK_AFTER_MS ? (
                    <>
                      <p className="text-sm text-white">Taking a while</p>
                      <form action={retry.bind(null, p.id)}>
                        <SubmitButton className={whiteBtn}>Stuck?<span className="sr-only"> Retry {p.name ?? "photo"}</span></SubmitButton>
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
        <Viewer photos={viewable} index={openIndex} eventTitle={eventTitle} currentUserId={currentUserId} deletePhoto={deletePhoto}
          opener={openerRef} onMove={(i) => setOpenId(viewable[i].id)} onClose={() => setOpenId(null)} />
      )}
    </section>
  );
}
