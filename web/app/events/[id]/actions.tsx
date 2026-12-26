"use client";
// "Upload photos" and "Download all". One element, so each control exists once in the DOM: on a phone it is
// the bar pinned to the bottom, from 1024 px it sits inline at the right of the header (ADR-0019).
// Zip states: Download all, Making zip (disabled), "Taking a while" with Try again (pending over 10 minutes),
// Download all (zip) (or, when newer photos aren't in it, a note and Make a new zip as the main button),
// or the failure line with Try again.
// The 3 s refresh while preparing lives in Grid.
import { EVENT_ACTIONS_BAR } from "@/lib/layout";
import { SubmitButton, type ZipState } from "./grid";

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const UploadIcon = () => <svg {...icon}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>;
const DownloadIcon = () => <svg {...icon}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>;

const Spinner = () => <svg {...icon} className="animate-spin"><path d="M12 3a9 9 0 1 0 9 9" /></svg>;
// A line above the buttons: on a phone it takes the whole row of the bar, from 1024 px it sits inline.
const note = "basis-full text-center text-sm lg:basis-auto";

// Phone: one line per button, so labels never wrap; the buttons share the row.
const grow = "flex-1 whitespace-nowrap max-lg:px-3 lg:flex-none";
// A quiet text link on its own row on a phone (a 44 px tap target), inline from 1024 px.
const quiet = "basis-full min-h-11 text-center text-base underline underline-offset-4 lg:basis-auto";

export function EventActions({ zip, hasReady, eventId, requestZip }: {
  zip: ZipState; hasReady: boolean; eventId: string; requestZip: () => Promise<void>;
}) {
  const stale = hasReady && zip.state === "ready" && zip.newer > 0;
  return (
    <div data-testid="event-actions"
      className={EVENT_ACTIONS_BAR}>
      <button type="button" className={`btn ${stale ? "btn-secondary" : "btn-primary"} ${grow}`}
        onClick={() => document.getElementById("photo-input")?.click()}>
        <UploadIcon />Upload photos
      </button>
      {!hasReady ? (
        <p className={`${note} order-first text-ink-2 lg:order-none lg:text-base`}>Nothing to download yet</p>
      ) : zip.state === "preparing" ? (
        <>
          <p role="status" className={`${note} order-first text-ink-2 lg:order-none`}>You can leave this page.</p>
          <button type="button" disabled className={`btn btn-secondary ${grow} disabled:opacity-50`}><Spinner />Making zip</button>
        </>
      ) : zip.state === "updating" ? (
        <>
          <p role="status" className={`${note} order-first text-ink-2 lg:order-none`}>Updating the zip after a photo was removed…</p>
          <button type="button" disabled className={`btn btn-secondary ${grow} disabled:opacity-50`}><Spinner />Making zip</button>
        </>
      ) : zip.state === "stuck" ? (
        <>
          <p role="status" className={`${note} order-first text-ink-2 lg:order-none lg:text-left`}>Taking a while. Your photos are fine.</p>
          <form action={requestZip} className="contents"><SubmitButton className={`btn btn-secondary ${grow}`}>Try again</SubmitButton></form>
        </>
      ) : zip.state === "ready" && zip.newer > 0 ? (
        <>
          <p role="status" className={`${note} order-first text-ink-2 lg:order-none lg:text-left`}>
            This zip is missing {zip.newer} newer {zip.newer === 1 ? "photo" : "photos"}.
          </p>
          <form action={requestZip} className="contents"><SubmitButton className={`btn btn-primary ${grow}`}>Make a new zip</SubmitButton></form>
          <a href={`/api/events/${eventId}/zip`} className={quiet}>Download all (zip)</a>
        </>
      ) : zip.state === "ready" ? (
        <>
          <a href={`/api/events/${eventId}/zip`} className={`btn btn-secondary ${grow}`}><DownloadIcon />Download all (zip)</a>
          <form action={requestZip} className="contents"><SubmitButton className={quiet}>Make a new zip</SubmitButton></form>
        </>
      ) : zip.state === "failed" ? (
        <>
          <p role="alert" className={`${note} order-first text-red-text lg:order-none lg:text-left`}>The zip didn’t finish. Your photos are fine.</p>
          <form action={requestZip} className="contents"><SubmitButton className={`btn btn-secondary ${grow}`}>Try again</SubmitButton></form>
        </>
      ) : (
        <form action={requestZip} className="contents">
          <SubmitButton className={`btn btn-secondary ${grow}`}><DownloadIcon />Download all</SubmitButton>
        </form>
      )}
    </div>
  );
}
