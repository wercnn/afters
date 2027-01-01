"use client";
// The one download button on a computer (ADR-0024). It follows what is shown: everyone, one person, or the ticked
// photos. The visible label is short ("Download (12)"); the accessible name says all of it. One photo is a plain link to
// the original; two or more call `requestDownload`, which returns a ready zip (the browser goes to it at once) or a
// job. While it runs the button keeps its words and shows a fill that grows on an estimate (it never reaches the end
// by itself); it polls `downloadStatus` every 2 s while the page is open. When the zip is done the fill completes, the
// download starts by itself and the arrow turns into a tick for 3 s (data-state="done"); then, for ticked photos, Select
// ends and the ticks clear (owner, 1 Jan). Pressing during the tick goes to the same file at once. The width is fixed by a hidden "Download (888)" in the same grid cell as the label. The parent
// remounts this (a `key`) when what is shown changes, which resets it and stops the polling.
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Button, buttonClass } from "@/components/button";
import { Message } from "@/components/message";
import { SELECTION_MAX } from "@/lib/selection";
import { endSelecting } from "./ticks";
import { downloadStatus, requestDownload } from "./download-actions";

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const CheckIcon = () => <svg {...icon} className="dl-pop"><path d="M5 12l5 5 9-10" /></svg>;
const DownloadIcon = () => <svg {...icon}><path d="M12 4v12M7 11l5 5 5-5M4 20h16" /></svg>;
const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

const POLL_MS = 2000;
const POLL_ERRORS_MAX = 5; // about 10 s of failed checks, then give the button back
type Phase = { k: "idle" | "asking" | "failed" | "stuck" | "error" | "lost" } | { k: "preparing"; jobId: number } | { k: "ready"; url: string; tick: boolean };
type Answer = { kind: string; url?: string; jobId?: number };

// A file download or the sign-in page: a plain browser navigation, not a Next.js route change.
function go(url: string) {
  window.location.href = url;
}

function settle(r: Answer, set: Dispatch<SetStateAction<Phase>>) {
  if (r.kind === "signed-out") { go(`/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); return; }
  if (r.kind === "ready" && r.url) { set({ k: "ready", url: r.url, tick: true }); go(r.url); return; }
  if (r.kind === "preparing") { set((p) => (p.k === "preparing" || r.jobId === undefined ? p : { k: "preparing", jobId: r.jobId })); return; }
  // "gone" (expired, or a rebuild replaced it) reads as not finished: pressing again starts a fresh one.
  set({ k: r.kind === "stuck" ? "stuck" : r.kind === "error" ? "error" : "failed" });
}

// The icon and the words, sized for a 3-digit count: the hidden sizer shares the grid cell with the label.
function Face({ n, icon }: { n: number; icon: ReactNode }) {
  return (
    <>
      {icon}
      <span className="grid justify-items-center tabular-nums">
        <span aria-hidden="true" className="invisible [grid-area:1/1]">Download (888)</span>
        <span className="[grid-area:1/1]">Download ({n})</span>
      </span>
    </>
  );
}
const TICK_MS = 3000; // how long the tick stays before the arrow is back

// On a wide screen the message sits on the Select row, left of Select (clear of it), so the row above keeps its height.
const note = "order-first basis-full text-right lg:absolute lg:top-full lg:right-24 lg:order-none lg:mt-4 lg:flex lg:h-11 lg:basis-auto lg:items-center lg:whitespace-nowrap lg:bg-table"; // lg:bg-table: the message covers the photos under it while the bar is stuck (the one place Message gets a background)

export function DownloadButton({ eventId, ids, all, whose, selecting = false, ticked = false }: {
  eventId: string; ids: string[]; all: boolean; whose: string; selecting?: boolean; ticked?: boolean; // `ticked`: `ids` are the ticked photos (Select ends after the ✓); `ids`: the photos covered; `all`: the whole event; `whose`: "", "your " or "Mia’s "
}) {
  const n = ids.length;
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const alive = useRef(true);
  const asking = useRef(false);
  const jobId = phase.k === "preparing" ? phase.jobId : null;
  const fillRef = useRef<HTMLSpanElement>(null);
  const busy0 = phase.k === "asking" || phase.k === "preparing";
  // The fill grows on an estimate while busy, never to the end by itself. Its clock starts when the button becomes busy
  // and is not restarted when "asking" turns into "preparing" (the deps are busy0 and n, not the phase).
  useEffect(() => {
    const el = fillRef.current;
    if (!el || !busy0) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.style.transition = "none"; el.style.opacity = "1";
    const est = 1500 + 120 * n, t0 = performance.now();
    let raf = 0;
    const frame = () => {
      const w = 92 * (1 - Math.exp(-(performance.now() - t0) / (0.55 * est)));
      el.style.width = `${still ? Math.floor(w / 25) * 25 : w}%`; // reduced motion: steps of 25 %
      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [busy0, n]);
  // Done: the fill completes and fades (no transition with reduced motion); anything else that isn't busy: empty.
  useEffect(() => {
    const el = fillRef.current;
    if (!el || busy0) return;
    if (phase.k !== "ready") { el.style.transition = "none"; el.style.width = "0"; return; }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.style.transition = still ? "none" : "width 0.3s ease-out, opacity 0.3s ease 0.3s";
    el.style.width = "100%"; el.style.opacity = "0";
    const t = setTimeout(() => { el.style.transition = "none"; el.style.width = "0"; }, still ? 0 : 700);
    return () => clearTimeout(t);
  }, [busy0, phase.k]);
  // After 3 s the tick goes back to the arrow; after ticked photos, Select ends too and the ticks clear (owner, 1 Jan).
  useEffect(() => {
    if (phase.k !== "ready" || !phase.tick) return;
    const t = setTimeout(() => { setPhase((p) => (p.k === "ready" ? { ...p, tick: false } : p)); if (ticked) endSelecting(); }, TICK_MS);
    return () => clearTimeout(t);
  }, [phase, ticked]);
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

  const btn = "min-w-0 whitespace-nowrap";
  const aria = all ? `Download ${plural(n)}` : whose ? `Download ${whose}${plural(n)}` : `Download ${n} ticked ${n === 1 ? "photo" : "photos"}`;
  if (n === 0 && selecting) return <Button kind="secondary" disabled aria-label="Download 0 ticked photos" className={btn}><Face n={0} icon={<DownloadIcon />} /></Button>;
  if (n === 0) return <p className="text-ink-2">Nothing to download yet</p>;
  if (n === 1) {
    return <a href={`/api/photos/${ids[0]}/download`} aria-label="Download photo" className={buttonClass("secondary", btn)}><Face n={1} icon={<DownloadIcon />} /></a>;
  }
  if (!all && n > SELECTION_MAX) {
    return (
      <>
        <Message kind="note" className={note}>Too many to zip at once ({SELECTION_MAX} max). Use Select.</Message>
        <Button kind="secondary" disabled aria-label={aria} className={btn}><Face n={n} icon={<DownloadIcon />} /></Button>
      </>
    );
  }
  const busy = phase.k === "asking" || phase.k === "preparing";
  const done = phase.k === "ready" && phase.tick;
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
      <Button kind="secondary" disabled={busy} aria-busy={busy || undefined} aria-label={aria} onClick={press} className={`relative overflow-hidden ${busy ? "!opacity-100" : ""} ${btn}`}
        data-state={done ? "done" : undefined}>
        <span ref={fillRef} aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-0 bg-ink/15" />
        <span className="relative flex items-center gap-2"><Face n={n} icon={done ? <CheckIcon /> : <DownloadIcon />} /></span>
      </Button>
    </>
  );
}
