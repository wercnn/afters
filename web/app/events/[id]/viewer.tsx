"use client";
// Full-screen photo viewer (docs/design.md, "Photo viewer"). Opened from the grid; the grid owns which photo is open.
// No sprocket holes here: only FilmStrip may draw them (ADR-0019).
import { useEffect, useRef, useState } from "react";
import type { GridPhoto } from "./grid";
import { SprocketRow } from "@/components/film-strip";

const iconBtn = "flex size-11 items-center justify-center border border-white/40 bg-ink/70 text-white";
const outlineBtn = "min-h-11 border-2 border-white px-4 text-base font-semibold text-white";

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

  useEffect(() => {
    const from = opener.current;
    closeRef.current?.focus();
    return () => from?.focus();
  }, [opener]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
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
        <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className={iconBtn}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
      </div>
      <SprocketRow />
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL */}
        <img src={photo.thumbUrl!} alt={photo.name ?? "Photo"} className="max-h-full max-w-full object-contain" />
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
        <p className="text-base">
          Uploaded by {mine ? "you" : photo.uploaderName}
          {time && <span className="hidden lg:inline">, {eventTitle}, taken at {time}</span>}
          {time && <span className="lg:hidden"> · Taken at {time}</span>}
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={`/api/photos/${photo.id}/download`} className="flex min-h-11 items-center bg-white px-4 text-base font-semibold text-ink">Download original</a>
          {mine && (confirming ? (
            <>
              <form action={deletePhoto.bind(null, photo.id)}>
                <button className="min-h-11 bg-red px-4 text-base font-semibold text-white">Really delete?</button>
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
