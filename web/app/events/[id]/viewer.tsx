"use client";
// Full-screen photo viewer (docs/design.md, "Photo viewer"). Opened from the grid; the grid owns which photo is open.
// Its sprocket rows come from film-strip.tsx, the only file that draws holes (ADR-0019).
import { useEffect, useRef, useState } from "react";
import type { GridPhoto } from "./grid";
import { SprocketRow } from "@/components/film-strip";
import { SubmitButton } from "@/components/submit-button";
import { useFullScreen } from "@/components/use-full-screen";
import { SaveToPhone } from "./save-to-phone";
import { ByDevice } from "./by-device";

const iconBtn = "flex size-11 items-center justify-center border border-white/40 bg-ink/70 text-white";
const outlineBtn = "btn border-2 border-white text-white";

// "2026-12-21T21:14:05" -> "21:14". A local wall-clock time, so no timezone conversion.
export function clockTime(local: string | null): string | null {
  const m = local ? /[T ](\d{2}):(\d{2})/.exec(local) : null;
  return m ? `${m[1]}:${m[2]}` : null;
}

export function Viewer({ eventId, photos, index, eventTitle, currentUserId, isOwner, deletePhoto, onMove, onClose, opener }: {
  eventId: string; photos: GridPhoto[]; index: number; eventTitle: string; currentUserId: string; isOwner: boolean;
  deletePhoto: (photoId: string) => Promise<void>;
  onMove: (index: number) => void; onClose: () => void;
  opener: React.RefObject<HTMLElement | null>;
}) {
  const photo = photos[index];
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const confirming = confirmId === photo.id;
  const move = (to: number) => { if (to >= 0 && to < photos.length) onMove(to); };
  const box = useRef<HTMLDivElement>(null);
  // Back, Escape, focus in and out, and the Tab trap come from the shared helper (components/use-full-screen.ts).
  // If the photo was deleted, its tile is gone: focus the first remaining tile, or "Upload photos", never the page.
  const { close } = useFullScreen({
    active: true, onClose, container: box, opener,
    fallback: () => document.querySelector<HTMLElement>('section[aria-label="Photos"] button:has(img)')
      ?? document.querySelector<HTMLElement>('[data-testid="event-actions"] button'),
  });

  // Focus follows the two-step delete. "Really delete?" takes focus when it appears (autoFocus). After Keep it,
  // "Delete photo" does, since the pressed button unmounts (only after that tap, not when stepping to another photo).
  const keptIt = useRef(false);
  useEffect(() => {
    if (!keptIt.current || confirming) return;
    keptIt.current = false;
    box.current?.querySelector<HTMLElement>("[data-delete]")?.focus();
  }, [confirming]);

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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") move(index - 1);
      else if (e.key === "ArrowRight") move(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const time = clockTime(photo.takenAt);
  const mine = photo.uploaderId === currentUserId;
  // The uploader or a group owner may delete (RLS decides; this only decides whether to show the button).
  // An owner deleting someone else's photo is told whose it is.
  const canDelete = mine || isOwner;
  const whose = mine ? "" : `${photo.uploaderName}’s `;
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={`Photo viewer, ${eventTitle}`} className="pt-safe px-safe fixed inset-0 z-10 flex flex-col bg-ink text-white">
      <div className="flex items-center justify-between px-3 py-2 short:absolute short:inset-x-0 short:top-0 short:z-[1] short:bg-ink/60 short:px-[calc(12px+env(safe-area-inset-left,0px))]">
        <p className="text-frame-no">{index + 1} of {photos.length}</p>
        <button data-autofocus type="button" aria-label="Close" onClick={close} className={iconBtn}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
      </div>
      <div className="short:hidden"><SprocketRow /></div>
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
      <div className="short:hidden"><SprocketRow /></div>
      <div className="flex flex-col gap-3 px-3 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] lg:flex-row lg:items-center lg:justify-between short:absolute short:inset-x-0 short:bottom-0 short:z-[1] short:flex-row short:items-center short:justify-between short:bg-ink/60 short:py-2 short:px-[calc(12px+env(safe-area-inset-left,0px))]">
        <p className="text-[19px] font-semibold">
          Uploaded by {mine ? "you" : photo.uploaderName}
          {time && <span className="hidden lg:inline">, {eventTitle}, taken at {time}</span>}
          {time && <span className="lg:hidden"> · Taken at {time}</span>}
        </p>
        <div className="flex flex-wrap gap-3">
          {/* An iPhone or iPad saves into Photos through the share sheet (a plain download lands in Files there; owner,
              27 Dec), Android downloads, a computer downloads the original; by device, not width (1.8w). */}
          <ByDevice phone={
            <SaveToPhone key={photo.id} selection eventId={eventId} label="Save to phone" downloadLabel="Download photo" className="!flex-none !border-white !bg-white !text-ink"
              photos={[{ id: photo.id, name: photo.name, bytes: photo.bytes ?? null, mime: photo.mime ?? null }]} />
          } computer={<a href={`/api/photos/${photo.id}/download`} className="btn bg-white text-ink">Download original</a>} />
          {canDelete && (confirming ? (
            <>
              <form action={deletePhoto.bind(null, photo.id)}>
                <SubmitButton className="btn btn-primary" autoFocus>{mine ? "Really delete?" : `Really delete ${whose}photo?`}</SubmitButton>
              </form>
              <button type="button" className={outlineBtn} onClick={() => { keptIt.current = true; setConfirmId(null); }}>Keep it</button>
            </>
          ) : (
            <button type="button" data-delete className={outlineBtn} onClick={() => setConfirmId(photo.id)}>{mine ? "Delete photo" : `Delete ${whose}photo`}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
