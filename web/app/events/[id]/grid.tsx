"use client";
// Thumbnail grid with viewer and retry. Thumbnails are presigned on the server (see docs/architecture.md,
// "Viewing and downloading"). While anything is processing, the page re-fetches every 3 s.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FilmStrip } from "@/components/film-strip";
import { Viewer } from "./viewer";
import { frameNumbers, newestFirst } from "@/lib/frames";
import { SubmitButton } from "@/components/submit-button";
import { SELECT_ROW } from "@/lib/layout";
import { SELECTION_MAX, byParam, toggleId, type SelectionState } from "@/lib/selection";
import { useFilter } from "./use-filter";
import { SaveToPhone } from "./save-to-phone";
import { ByDevice, useSaveMethod } from "./by-device";
export { SubmitButton };

export type GridPhoto = { id: string; status: string; name: string | null; thumbUrl: string | null; gridUrl?: string | null; bytes?: number | null; mime?: string | null; createdAt: string; processingSince: string | null; uploaderId: string; uploaderName: string; takenAt: string | null };

export type ZipState = { state: "none" | "preparing" | "updating" | "stuck" | "failed" } | { state: "ready"; at: string; newer: number };

const REFRESH_MS = 3000;
// 1.8p: the first row (up to 5 columns at the widest) loads at once with high priority; the rest lazily, as it nears
// the screen. Below-the-fold thumbnails then don't compete with the first ones on a slow phone connection.
const FIRST_ROW = 5;
const imgLoading = (i: number) => (i < FIRST_ROW
  ? { loading: "eager" as const, fetchPriority: "high" as const }
  : { loading: "lazy" as const, fetchPriority: "auto" as const });
// The grid's 400 px thumbnail (1.8q), or the viewer's 1000 px one if there is no small one (a photo from before
// 1.8qb that the backfill hasn't reached, or a failed write): one error, then the big one.
function GridImg({ photo, className, ...rest }: { photo: GridPhoto; className: string } & ReturnType<typeof imgLoading>) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  const src = !failed && photo.gridUrl ? photo.gridUrl : photo.thumbUrl!;
  // The first images load with the server's HTML and can fail before React is listening, so check once on mount too.
  useEffect(() => {
    const img = ref.current;
    if (img && photo.gridUrl && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [photo.gridUrl]);
  // eslint-disable-next-line @next/next/no-img-element -- presigned storage URL; no image optimizer for it
  return <img ref={ref} src={src} alt={`${photo.name ?? "Photo"}, by ${photo.uploaderName}`} {...rest} className={className}
    onError={() => { if (!failed && photo.gridUrl) setFailed(true); }} />;
}
const STUCK_AFTER_MS = 2 * 60 * 1000; // show "Try again" only after this long in processing (ADR-0017)


const tile = "relative flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-center";
const whiteBtn = "min-h-11 bg-white px-3 text-sm font-semibold text-ink";

const Tick = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={3}>
    <path d="M5 12l5 5 9-10" />
  </svg>
);
const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

type GridProps = {
  eventId: string; photos: GridPhoto[]; groupName: string; eventTitle: string; retry: (photoId: string) => Promise<void>;
  zip: ZipState;
  currentUserId: string; isOwner: boolean; deletePhoto: (photoId: string) => Promise<void>;
  selection: SelectionState | null;
};

// The person shown comes from the address (1.8qa), so a "Photos by" tap filters at once. A different person remounts
// the grid, which leaves Select mode and clears the ticks, as a page load did before.
export function Grid({ uploaderIds, names, requestSelectionZip, ...props }: GridProps & {
  uploaderIds: string[]; names: Record<string, string>; requestSelectionZip: (by: string | null, form: FormData) => Promise<void>;
}) {
  const filterId = useFilter(props.currentUserId, uploaderIds);
  const by = byParam(filterId, props.currentUserId);
  return <FilteredGrid key={filterId ?? "all"} {...props} filterId={filterId} filterName={filterId ? names[filterId] : undefined}
    requestSelectionZip={(form) => requestSelectionZip(by, form)} />;
}

function FilteredGrid({ eventId, photos, filterId, filterName, groupName, eventTitle, retry, zip, currentUserId, isOwner, deletePhoto, selection, requestSelectionZip }: GridProps & {
  filterId: string | null; filterName?: string; requestSelectionZip: (form: FormData) => Promise<void>;
}) {
  const router = useRouter();
  // Frame numbers are the event's: counted over all photos, then the person filter (1.6h) picks what is shown.
  const numbers = frameNumbers(photos);
  const shown = newestFirst(photos).filter((p) => filterId === null || p.uploaderId === filterId);
  // The viewer steps through the photos that have an image, in grid order.
  const viewable = shown.filter((p) => p.status === "ready" && p.thumbUrl);
  const [openId, setOpenId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  // If the open photo was deleted (the page re-rendered without it), the viewer closes by itself.
  const openIndex = viewable.findIndex((p) => p.id === openId);
  const open = openIndex >= 0;
  // null until mounted, so the server render and the first client render agree (no "Try again" yet).
  const [now, setNow] = useState<number | null>(null);
  const busy = photos.some((p) => p.status === "processing") || zip.state === "preparing" || zip.state === "updating" || selection?.state === "preparing";
  // Select mode (1.6g): tapping a ready photo ticks it instead of opening it. Leaving the mode clears the ticks.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const stopSelecting = () => { setSelecting(false); setPicked([]); };
  const toggle = (id: string) => setPicked((ids) => toggleId(ids, id));
  // A photo deleted or no longer ready while ticked drops out of the selection.
  const chosen = picked.filter((id) => viewable.some((p) => p.id === id));

  // While selecting, the phone's bottom action bar is hidden under the Select bar (globals.css, html[data-selecting]):
  // since 1.8t it is two rows, taller than the Select bar, so the Upload button showed above it.
  useEffect(() => {
    document.documentElement.toggleAttribute("data-selecting", selecting);
    return () => document.documentElement.removeAttribute("data-selecting");
  }, [selecting]);

  useEffect(() => {
    if (!selecting) return;
    // Escape belongs to a full-screen view or dialog that is open on top (menu, phone upload panel).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog]")) { setSelecting(false); setPicked([]); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selecting]);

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
      {viewable.length > 0 && (
        <div className={SELECT_ROW}>
          <button type="button" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            className="ml-auto min-h-11 px-2 font-semibold underline underline-offset-4">
            {selecting ? "Cancel" : "Select"}
          </button>
        </div>
      )}
      {shown.length === 0 && filterId !== null ? (
        // A person whose only photos are near-duplicates (they are left out of the list, and out of awards).
        <p className="text-ink-2">{filterId === currentUserId ? "All your photos" : `All of ${filterName ?? "their"}’s photos`} here are duplicates of others.</p>
      ) : photos.length === 0 ? (
        <div className="flex flex-col gap-4">
          <FilmStrip blank={3} />
          <h2 className="text-[32px] font-bold leading-tight">Nobody’s developed this one</h2>
          <p className="text-ink-2">Upload the first photos and everyone in {groupName} can add theirs.</p>
        </div>
      ) : (
        <FilmStrip frames={shown.map((p, i) => ({
          key: p.id,
          number: numbers.get(p.id),
          children: (
            <div data-status={p.status} className="h-full w-full">
              {p.status === "ready" && p.thumbUrl && selecting ? (
                <button type="button" aria-pressed={chosen.includes(p.id)} onClick={() => toggle(p.id)}
                  className={`relative h-full w-full ${chosen.includes(p.id) ? "outline outline-4 -outline-offset-4 outline-pen" : ""}`}>
                  <GridImg photo={p} {...imgLoading(i)} className={`h-full w-full object-cover ${chosen.includes(p.id) ? "opacity-80" : ""}`} />
                  <span aria-hidden="true" className={`absolute top-2 right-2 flex size-8 items-center justify-center rounded-full border-2 border-white ${chosen.includes(p.id) ? "bg-pen text-white" : "bg-black/30 text-transparent"}`}>
                    <Tick />
                  </span>
                </button>
              ) : p.status === "ready" && p.thumbUrl ? (
                <button type="button" className="h-full w-full" onClick={(e) => { openerRef.current = e.currentTarget; setOpenId(p.id); }}>
                  <GridImg photo={p} {...imgLoading(i)} className="h-full w-full object-cover" />
                </button>
              ) : p.status === "failed" || p.status === "ready" ? (
                // A ready photo with no thumbnail never gets an image, so it is shown (and retried) as failed.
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
                        <SubmitButton className={whiteBtn}>Try again<span className="sr-only"> {p.name ?? "photo"}</span></SubmitButton>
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
      {selecting && (
        <div data-testid="selection-bar"
          className="fixed inset-x-0 bottom-0 z-[6] border-t border-rule bg-table lg:left-64 pl-[calc(14px+env(safe-area-inset-left,0px))] pr-[calc(14px+env(safe-area-inset-right,0px))] pt-[14px] pb-[calc(14px+env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2">
            {/* The count is in the button (owner, 27 Dec); this line is read out only. */}
            <p role="status" className="sr-only">
              {chosen.length === 0 ? "Tap photos to select them" : `${chosen.length} selected${chosen.length >= SELECTION_MAX ? ` (${SELECTION_MAX} at most)` : ""}`}
            </p>
            {/* Phone (by device, 1.8w): one tap saves the ticked photos to the phone and leaves Select mode (1.6lb, 1.6le);
                a computer, at any width, gets a selection zip, as before. */}
            <ByDevice phone={
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {chosen.length > 0 ? (
                  <SaveToPhone key={`selection:${chosen.join(",")}`} selection onDone={stopSelecting} eventId={eventId} label={`Save ${plural(chosen.length)} to your phone`}
                    downloadLabel={`Download ${plural(chosen.length)}`}
                    photos={viewable.filter((p) => chosen.includes(p.id)).map((p) => ({ id: p.id, name: p.name, bytes: p.bytes ?? null, mime: p.mime ?? null }))} />
                ) : (
                  <SelectHint />
                )}
              </div>
            } computer={
              <form action={requestSelectionZip} className="flex flex-1 gap-2 lg:flex-none">
                {chosen.map((id) => <input key={id} type="hidden" name="photo" value={id} />)}
                {chosen.length > 0 ? (
                  <SubmitButton className="btn btn-primary flex-1 whitespace-nowrap lg:flex-none">Download {plural(chosen.length)}</SubmitButton>
                ) : (
                  <button type="button" disabled className="btn btn-secondary whitespace-nowrap opacity-60">Tick photos to download them</button>
                )}
              </form>
            } />
            <button type="button" onClick={stopSelecting} className="btn btn-secondary whitespace-nowrap">Cancel</button>
          </div>
        </div>
      )}
      {/* The fixed bar would cover the last row of photos. */}
      {selecting && <div aria-hidden="true" className="h-28" />}
      {open && (
        <Viewer eventId={eventId} photos={viewable} index={openIndex} eventTitle={eventTitle} currentUserId={currentUserId} isOwner={isOwner} deletePhoto={deletePhoto}
          opener={openerRef} onMove={(i) => setOpenId(viewable[i].id)} onClose={() => setOpenId(null)} />
      )}
    </section>
  );
}

// With nothing ticked: "Tick photos to save them" on an iPhone or iPad, "… to download them" on Android.
function SelectHint() {
  const verb = useSaveMethod() === "download" ? "download" : "save";
  return <button type="button" disabled className="btn btn-secondary min-w-0 flex-1 whitespace-nowrap opacity-60">Tick photos to {verb} them</button>;
}
