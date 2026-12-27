"use client";
// "Upload photos" and ONE download button (1.8o, design pick 4A). One element, so each control exists once in the DOM:
// on a phone it is the bar pinned to the bottom, from 1024 px it sits inline at the right of the header (ADR-0019).
// The button follows what is shown: Everyone is "Download all N photos" (the event zip), one person is
// "Download Mia’s N photos" (a selection zip of their ready photos), and after a Select download the same area shows
// that selection's state. Every state (zipping, ready with "Made HH:MM", failed, expired) shows here, not in a box.
// Event zip states: idle, Zipping (disabled), "Taking a while" with Try again (pending over 10 minutes), Save N photos
// (zip) (or, when newer photos aren't in it, a note and Make a new zip as the main button), or the failure line.
// The 3 s refresh while preparing lives in Grid.
import { useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { EVENT_ACTIONS_BAR } from "@/lib/layout";
import { SELECTION_MAX, byParam, eventPath, type SelectionState } from "@/lib/selection";
import { useFilter } from "./use-filter";
import { SaveToPhone, type SavePhoto } from "./save-to-phone";
import { ByDevice } from "./by-device";
import { SubmitButton, type ZipState } from "./grid";

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const PlusIcon = () => <svg {...icon} width={24} height={24} strokeWidth={2.4}><path d="M12 5v14M5 12h14" /></svg>;
const UploadIcon = () => <svg {...icon}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>;
const DownloadIcon = () => <svg {...icon}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>;

const Spinner = () => <svg {...icon} className="animate-spin"><path d="M12 3a9 9 0 1 0 9 9" /></svg>;
const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;
const noop = () => () => {};

// A line above the buttons: on a phone it takes the whole row of the bar, from 1024 px it sits inline.
const note = "basis-full text-center text-sm lg:basis-auto";
const noteLine = `${note} order-first text-ink-2 lg:order-none lg:text-left`;

// Phone: one line per button, so labels never wrap. Upload always has the whole first row and the download button the
// next, whatever is selected (owner pick A, 27 Dec: before, a short label squeezed in beside Upload and the buttons jumped).
const grow = "flex-1 whitespace-nowrap max-lg:px-3 lg:flex-none";
// On a phone (1.6lb, owner pick 1): one row, a square "+" for Upload beside the wide Save to phone button.
const uploadSquare = "max-lg:size-12 max-lg:flex-none max-lg:!px-0";
// A person's name or a long sentence may wrap on a phone.
const growWrap = "flex-[1.5] max-lg:px-2 lg:flex-none";
// A quiet text link on its own row on a phone (a 44 px tap target), inline from 1024 px.
const quiet = "basis-full min-h-11 text-center text-base underline underline-offset-4 lg:basis-auto";

// "Made 14:05 · original photos", in the viewer's own time zone. The time is empty on the server and while hydrating,
// so both renders agree; the real time follows at once.
function MadeNote({ at }: { at: string }) {
  const time = useSyncExternalStore(noop, () => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }), () => "");
  return <p role="status" className={noteLine}>{time ? `Made ${time} · original photos` : "Original photos"}</p>;
}

// The state of the last "Download N photos" (a person's album or ticked photos): a snapshot of those photos.
function SelectionDownload({ selection, eventId, backHref }: { selection: SelectionState; eventId: string; backHref: string }) {
  const n = plural(selection.count);
  if (selection.state === "preparing") {
    return (
      <>
        <p role="status" className={noteLine}>You can leave this page.</p>
        <button type="button" disabled className={`btn btn-secondary ${grow} disabled:opacity-50`}><Spinner />Zipping {n}…</button>
      </>
    );
  }
  if (selection.state === "ready") {
    return (
      <>
        <a href={`/api/events/${eventId}/zip?job=${selection.jobId}`} className={`btn btn-secondary ${grow}`}><DownloadIcon />Save {n} (zip)</a>
        <MadeNote at={selection.at} />
        <Link href={backHref} className={quiet}>Choose again</Link>
      </>
    );
  }
  const text = selection.state === "failed" ? "Couldn’t zip those photos."
    : selection.state === "empty" ? "Those photos aren’t available any more." : "That download has expired.";
  return (
    <>
      <p role={selection.state === "failed" ? "alert" : "status"} className={`${noteLine} ${selection.state === "failed" ? "text-red-text" : ""}`}>{text}</p>
      <Link href={backHref} className={`btn btn-secondary ${grow}`}>Choose again</Link>
    </>
  );
}

// One person's album: their ready photos as a selection zip. At most SELECTION_MAX per zip.
function PersonDownload({ filter, requestSelectionZip }: { filter: { name: string | null; ids: string[] }; requestSelectionZip: (form: FormData) => Promise<void> }) {
  if (filter.ids.length === 0) return <p className={`${note} order-first text-ink-2 lg:order-none lg:text-base`}>Nothing to download yet</p>;
  if (filter.ids.length > SELECTION_MAX) {
    return <button type="button" disabled className={`btn btn-secondary ${growWrap} disabled:opacity-50`}>Too many to zip at once ({SELECTION_MAX} max). Use Select.</button>;
  }
  return (
    <form action={requestSelectionZip} className="contents">
      {filter.ids.map((id) => <input key={id} type="hidden" name="photo" value={id} />)}
      <SubmitButton className={`btn btn-secondary min-w-0 ${growWrap}`}>
        <DownloadIcon />
        {/* A long name is cut with an ellipsis; the button's accessible name keeps all of it. */}
        <span className="min-w-0 truncate">Download {filter.name === null ? "your" : `${filter.name}’s`} {plural(filter.ids.length)}</span>
      </SubmitButton>
    </form>
  );
}

// One person's album for the download button: their name (null for the viewer's own) and their ready photo ids.
export type Album = { name: string | null; ids: string[] };

export function EventActions({ zip, hasReady, readyCount, eventId, requestZip, albums, userId, uploaderIds, selection, requestSelectionZip, phonePhotos }: {
  zip: ZipState; hasReady: boolean; readyCount: number; eventId: string; requestZip: () => Promise<void>;
  albums: Record<string, Album>; userId: string; uploaderIds: string[]; selection: SelectionState | null; phonePhotos: SavePhoto[];
  requestSelectionZip: (by: string | null, form: FormData) => Promise<void>;
}) {
  // The person shown comes from the address, so a "Photos by" tap updates this button at once (1.8qa).
  const filterId = useFilter(userId, uploaderIds);
  const by = byParam(filterId, userId);
  const filter = filterId === null ? null : albums[filterId] ?? { name: "Someone", ids: [] };
  const backHref = eventPath(eventId, by);
  const requestThese = (form: FormData) => requestSelectionZip(by, form);
  const stale = hasReady && zip.state === "ready" && zip.newer > 0;
  const inZip = plural(Math.max(readyCount - (zip.state === "ready" ? zip.newer : 0), 0));
  const all = plural(readyCount);
  // Phone: Save to phone for what is shown (no zip on a phone, owner 27 Dec).
  const shownIds = filter ? new Set(filter.ids) : null;
  const toSave = shownIds ? phonePhotos.filter((p) => shownIds.has(p.id)) : phonePhotos;
  const downloadLabel = `Download ${filter ? `${filter.name === null ? "your" : `${filter.name}’s`} ` : ""}${plural(toSave.length)}`;
  const saveLabel = `Save ${filter ? `${filter.name === null ? "your" : `${filter.name}’s`} ` : ""}${plural(toSave.length)}${filter ? "" : " to your phone"}`;
  // On a phone the bar is fixed at the bottom and its height depends on its state (two button rows, sometimes a note or
  // "Choose again"). The page leaves exactly that much room below its last item (EVENT_MAIN reads --event-bar-h).
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--event-bar-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty("--event-bar-h"); };
  }, []);
  return (
    <div data-testid="event-actions" ref={barRef}
      className={EVENT_ACTIONS_BAR}>
      <button type="button" className={`btn ${stale && !filter && !selection ? "btn-secondary" : "btn-primary"} ${grow} ${uploadSquare}`}
        aria-label="Upload photos" onClick={() => document.getElementById("photo-input")?.click()}>
        <span className="lg:hidden"><PlusIcon /></span><span className="contents max-lg:hidden"><UploadIcon />Upload photos</span>
      </button>
      {/* Phone or computer is the device's call, not the width's (1.8w): a computer gets the zip at any width. */}
      <ByDevice phone={<SaveToPhone key={filterId ?? "all"} eventId={eventId} photos={toSave} label={saveLabel} downloadLabel={downloadLabel} />} computer={<>
      {selection ? (
        <SelectionDownload selection={selection} eventId={eventId} backHref={backHref} />
      ) : filter ? (
        <PersonDownload filter={filter} requestSelectionZip={requestThese} />
      ) : !hasReady ? (
        <p className={`${note} order-first text-ink-2 lg:order-none lg:text-base`}>Nothing to download yet</p>
      ) : zip.state === "preparing" ? (
        <>
          <p role="status" className={`${note} order-first text-ink-2 lg:order-none`}>You can leave this page.</p>
          <button type="button" disabled className={`btn btn-secondary ${grow} disabled:opacity-50`}><Spinner />Zipping {all}…</button>
        </>
      ) : zip.state === "updating" ? (
        <>
          <p role="status" className={`${note} order-first text-ink-2 lg:order-none`}>Updating the zip after a photo was removed…</p>
          <button type="button" disabled className={`btn btn-secondary ${grow} disabled:opacity-50`}><Spinner />Zipping {all}…</button>
        </>
      ) : zip.state === "stuck" ? (
        <>
          <p role="status" className={noteLine}>Taking a while. Your photos are fine.</p>
          <form action={requestZip} className="contents"><SubmitButton className={`btn btn-secondary ${grow}`}>Try again</SubmitButton></form>
        </>
      ) : zip.state === "ready" && zip.newer > 0 ? (
        <>
          <p role="status" className={noteLine}>
            This zip is missing {zip.newer} newer {zip.newer === 1 ? "photo" : "photos"}.
          </p>
          <form action={requestZip} className="contents"><SubmitButton className={`btn btn-primary ${grow}`}>Make a new zip</SubmitButton></form>
          <a href={`/api/events/${eventId}/zip`} className={quiet}>Save {inZip} (zip)</a>
        </>
      ) : zip.state === "ready" ? (
        <>
          <a href={`/api/events/${eventId}/zip`} className={`btn btn-secondary ${grow}`}><DownloadIcon />Save {inZip} (zip)</a>
          <MadeNote at={zip.at} />
          <form action={requestZip} className="contents"><SubmitButton className={quiet}>Make a new zip</SubmitButton></form>
        </>
      ) : zip.state === "failed" ? (
        <>
          <p role="alert" className={`${noteLine.replace("text-ink-2", "text-red-text")}`}>The zip didn’t finish. Your photos are fine.</p>
          <form action={requestZip} className="contents"><SubmitButton className={`btn btn-secondary ${grow}`}>Try again</SubmitButton></form>
        </>
      ) : (
        <form action={requestZip} className="contents">
          <SubmitButton className={`btn btn-secondary ${grow}`}><DownloadIcon />Download all {all}</SubmitButton>
        </form>
      )}
      </>} />
    </div>
  );
}
