"use client";
// The one download button on a computer (ADR-0024). It follows what is shown: everyone, one person, or the ticked
// photos. One photo is a plain link to the original; two or more call `requestDownload`, which returns a ready zip
// (the browser goes to it at once) or a job: then the button reads "Preparing…" and polls `downloadStatus` every 2 s
// while the page is open, and goes to the zip when it is done. The label then goes back to "Download N photos" with a
// tick instead of the arrow (data-state="done"); pressing it again goes to the same zip, for a browser that blocked
// that. The parent remounts this (a `key`) when what is shown changes, which resets it and stops the polling.
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Button, buttonClass } from "@/components/button";
import { Message } from "@/components/message";
import { EVENT_DOWNLOAD_W } from "@/lib/layout";
import { SELECTION_MAX } from "@/lib/selection";
import { downloadStatus, requestDownload } from "./download-actions";

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const CheckIcon = () => <svg {...icon}><path d="M5 12l5 5 9-10" /></svg>;
const DownloadIcon = () => <svg {...icon}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>;
const Spinner = () => <svg {...icon} className="animate-spin motion-reduce:animate-none"><path d="M12 3a9 9 0 1 0 9 9" /></svg>;
const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

const POLL_MS = 2000;
const POLL_ERRORS_MAX = 5; // about 10 s of failed checks, then give the button back
type Phase = { k: "idle" | "asking" | "failed" | "stuck" | "error" | "lost" } | { k: "preparing"; jobId: number } | { k: "ready"; url: string };
type Answer = { kind: string; url?: string; jobId?: number };

// A file download or the sign-in page: a plain browser navigation, not a Next.js route change.
function go(url: string) {
  window.location.href = url;
}

function settle(r: Answer, set: Dispatch<SetStateAction<Phase>>) {
  if (r.kind === "signed-out") { go(`/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); return; }
  if (r.kind === "ready" && r.url) { set({ k: "ready", url: r.url }); go(r.url); return; }
  if (r.kind === "preparing") { set((p) => (p.k === "preparing" || r.jobId === undefined ? p : { k: "preparing", jobId: r.jobId })); return; }
  // "gone" (expired, or a rebuild replaced it) reads as not finished: pressing again starts a fresh one.
  set({ k: r.kind === "stuck" ? "stuck" : r.kind === "error" ? "error" : "failed" });
}

// On a wide screen the message sits on the Select row, left of Select (clear of it), so the row above keeps its height.
const note = "order-first basis-full text-right lg:absolute lg:top-full lg:right-24 lg:order-none lg:mt-4 lg:flex lg:h-11 lg:basis-auto lg:items-center lg:whitespace-nowrap lg:bg-table"; // lg:bg-table: the message covers the photos under it while the bar is stuck (the one place Message gets a background)

export function DownloadButton({ eventId, ids, all, whose }: {
  eventId: string; ids: string[]; all: boolean; whose: string; // `ids`: the photos covered; `all`: the whole event; `whose`: "", "your " or "Mia’s "
}) {
  const n = ids.length;
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const alive = useRef(true);
  const asking = useRef(false);
  const jobId = phase.k === "preparing" ? phase.jobId : null;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (jobId === null) return;
    let inFlight = false, errors = 0;
    const t = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try { const r = await downloadStatus(eventId, jobId); errors = 0; if (alive.current) settle(r, setPhase); }
      catch { if (++errors >= POLL_ERRORS_MAX && alive.current) setPhase({ k: "lost" }); } // else try again in 2 s
      inFlight = false;
    }, POLL_MS);
    return () => clearInterval(t);
  }, [eventId, jobId]);

  if (n === 0) return <p className={`text-ink-2 lg:text-center ${EVENT_DOWNLOAD_W}`}>Nothing to download yet</p>;
  const grow = `min-w-0 whitespace-nowrap ${EVENT_DOWNLOAD_W}`; // a fixed width from 1024 px: the bar never changes size
  if (n === 1) {
    return <a href={`/api/photos/${ids[0]}/download`} className={buttonClass("secondary", grow)}><DownloadIcon />Download photo</a>;
  }
  if (!all && n > SELECTION_MAX) {
    return <Button kind="secondary" disabled className={`max-lg:flex-1 lg:text-base lg:leading-tight ${EVENT_DOWNLOAD_W}`}>Too many to zip at once ({SELECTION_MAX} max). Use Select.</Button>;
  }
  const label = `Download ${whose}${plural(n)}`;
  const busy = phase.k === "asking" || phase.k === "preparing";
  async function press() {
    if (phase.k === "ready") { go(phase.url); return; }
    if (asking.current) return;
    asking.current = true;
    setPhase({ k: "asking" });
    try {
      const r = await requestDownload(eventId, all ? "all" : ids);
      if (alive.current) settle(r, setPhase);
    } catch { if (alive.current) setPhase({ k: "error" }); }
    asking.current = false;
  }
  return (
    <>
      {phase.k === "failed" && <Message kind="error" className={note}>The zip didn’t finish. Your photos are fine.</Message>}
      {phase.k === "stuck" && <Message kind="note" className={note}>Taking a while. Your photos are fine.</Message>}
      {phase.k === "lost" && <Message kind="error" className={note}>Couldn’t check on the download. Try again.</Message>}
      {phase.k === "error" && <Message kind="error" className={note}>Couldn’t start that download. Please try again.</Message>}
      {/* Always mounted, filled only when ready, so screen readers announce the change. */}
      <Message kind="hidden">{phase.k === "ready" ? "Download started" : ""}</Message>
      <Button kind="secondary" disabled={busy} aria-busy={busy || undefined} onClick={press} className={grow}
        data-state={phase.k === "ready" ? "done" : undefined}>
        {busy ? <><Spinner />Preparing {plural(n)}…</> : (
          <>{phase.k === "ready" ? <CheckIcon /> : <DownloadIcon />}<span className="min-w-0 truncate">{label}</span></>
        )}
      </Button>
    </>
  );
}
