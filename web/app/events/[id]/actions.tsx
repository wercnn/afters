"use client";
// "Upload photos" and "Download all". One element, so each control exists once in the DOM: on a phone it is
// the bar pinned to the bottom, from 1024 px it sits inline at the right of the header (ADR-0019).
// The zip states, wording and behaviour are unchanged from 1.6d; the 3 s refresh while preparing lives in Grid.
import { SubmitButton, type ZipState } from "./grid";

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const UploadIcon = () => <svg {...icon}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>;
const DownloadIcon = () => <svg {...icon}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>;

const grow = "flex-1 lg:flex-none";

export function EventActions({ zip, hasReady, eventId, requestZip }: {
  zip: ZipState; hasReady: boolean; eventId: string; requestZip: () => Promise<void>;
}) {
  return (
    <div data-testid="event-actions"
      className="fixed inset-x-0 bottom-0 z-[5] flex items-center gap-2 border-t border-rule bg-table px-[14px] pt-[14px] pb-[calc(14px+env(safe-area-inset-bottom))] lg:static lg:border-0 lg:bg-transparent lg:p-0">
      <button type="button" className={`btn btn-primary ${grow}`}
        onClick={() => document.getElementById("photo-input")?.click()}>
        <UploadIcon />Upload photos
      </button>
      {!hasReady ? (
        <p className={`${grow} text-center text-ink-2`}>Nothing to download yet</p>
      ) : zip.state === "preparing" ? (
        <p role="status" className={`${grow} text-center text-ink-2`}>Preparing zip…</p>
      ) : zip.state === "ready" ? (
        <>
          <a href={`/api/events/${eventId}/zip`} className={`btn btn-secondary ${grow}`}><DownloadIcon />Download all (zip)</a>
          <form action={requestZip} className="contents"><SubmitButton className="min-h-11 text-sm underline">Make a new zip</SubmitButton></form>
        </>
      ) : zip.state === "failed" ? (
        <>
          <p role="alert" className="text-red-text">Couldn&apos;t build the zip.</p>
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
