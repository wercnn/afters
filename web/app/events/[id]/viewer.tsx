"use client";
// Full-screen photo viewer (docs/design.md, "Photo viewer"). Opened from the grid; the grid owns which photo is open.
// Its sprocket rows come from film-strip.tsx, the only file that draws holes (ADR-0019).
import { useEffect, useRef, useState } from "react";
import type { GridPhoto } from "./grid";
import { SprocketRow } from "@/components/film-strip";
import { SubmitButton } from "@/components/submit-button";

const iconBtn = "flex size-11 items-center justify-center border border-white/40 bg-ink/70 text-white";
const outlineBtn = "btn border-2 border-white text-white";

// "2026-12-21T21:14:05" -> "21:14". A local wall-clock time, so no timezone conversion.
export function clockTime(local: string | null): string | null {
  const m = local ? /[T ](\d{2}):(\d{2})/.exec(local) : null;
  return m ? `${m[1]}:${m[2]}` : null;
}

export function Viewer({ photos, index, eventTitle, currentUserId, deletePhoto, onMove, onClose, opener }: {
  photos: GridPhoto[]; index: number; eventTitle: string; currentUserId: string;
  deletePhoto: (photoId: string) => Promise<void>;
  onMove: (index: number) => void; onClose: () => void;
  opener: React.RefObject<HTMLElement | null>;
}) {
  const photo = photos[index];
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const confirming = confirmId === photo.id;
  const closeRef = useRef<HTMLButtonElement>(null);
  const move = (to: number) => { if (to >= 0 && to < photos.length) onMove(to); };
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });

  // Back closes the viewer (1.8i). Opening pushes one history entry; every way of closing goes through
  // history.back(), so the entry never lingers and the popstate handler is the single place that closes.
  // If the viewer unmounts some other way (a delete re-renders the page without the photo), the entry is
  // popped here. `alive` and the deferred check keep React's dev-only double mount from popping it early.
  const pushed = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    if (!pushed.current) { history.pushState({ viewer: true }, ""); pushed.current = true; }
    const onPop = () => { pushed.current = false; onCloseRef.current(); };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      alive.current = false;
      setTimeout(() => {
        if (!alive.current && pushed.current && history.state?.viewer) { pushed.current = false; history.back(); }
      }, 0);
    };
  }, []);
  const close = () => { if (history.state?.viewer) history.back(); else onClose(); };

  // A mostly horizontal drag of 50px or more on the photo moves to the next (left) or previous (right) one.
  const start = useRef<{ x: number; y: number } | null>(null);
  const onPointerUp = (e: React.PointerEvent) => {
    const from = start.current;
    start.current = null;
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > 2 * Math.abs(dy)) move(index + (dx < 0 ? 1 : -1));
  };

  useEffect(() => {
    const from = opener.current;
    closeRef.current?.focus();
    return () => from?.focus();
  }, [opener]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") move(index - 1);
      else if (e.key === "ArrowRight") move(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const time = clockTime(photo.takenAt);
  const mine = photo.uploaderId === currentUserId;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Photo viewer, ${eventTitle}`} className="fixed inset-0 z-10 flex flex-col bg-ink text-white">
      <div className="flex items-center justify-between px-3 py-2">
        <p className="text-frame-no">{index + 1} of {photos.length}</p>
        <button ref={closeRef} type="button" aria-label="Close" onClick={close} className={iconBtn}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
      </div>
      <SprocketRow />
      <div
        className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center px-3"
        onPointerDown={(e) => { start.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={onPointerUp} onPointerCancel={() => { start.current = null; }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL */}
        <img src={photo.thumbUrl!} alt={photo.name ?? "Photo"} className="h-full w-full object-contain" />
        {index > 0 && (
          <button type="button" aria-label="Previous photo" onClick={() => move(index - 1)} className={`${iconBtn} absolute left-3 top-1/2 -translate-y-1/2`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 4L7 12l8 8" /></svg>
          </button>
        )}
        {index < photos.length - 1 && (
          <button type="button" aria-label="Next photo" onClick={() => move(index + 1)} className={`${iconBtn} absolute right-3 top-1/2 -translate-y-1/2`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M9 4l8 8-8 8" /></svg>
          </button>
        )}
      </div>
      <SprocketRow />
      <div className="flex flex-col gap-3 px-3 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] lg:flex-row lg:items-center lg:justify-between">
        <p className="text-[19px] font-semibold">
          Uploaded by {mine ? "you" : photo.uploaderName}
          {time && <span className="hidden lg:inline">, {eventTitle}, taken at {time}</span>}
          {time && <span className="lg:hidden"> · Taken at {time}</span>}
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={`/api/photos/${photo.id}/download`} className="btn bg-white text-ink">Download original</a>
          {mine && (confirming ? (
            <>
              <form action={deletePhoto.bind(null, photo.id)}>
                <SubmitButton className="btn btn-primary">Really delete?</SubmitButton>
              </form>
              <button type="button" className={outlineBtn} onClick={() => setConfirmId(null)}>Keep it</button>
            </>
          ) : (
            <button type="button" className={outlineBtn} onClick={() => setConfirmId(photo.id)}>Delete photo</button>
          ))}
        </div>
      </div>
    </div>
  );
}
