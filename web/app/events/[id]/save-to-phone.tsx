"use client";
// Save to phone (1.6lb, owner picks 27 Dec, ADR-0023): on a phone the originals go straight to Photos through the share
// sheet instead of a zip. They are fetched through the access-checked download route (/api/photos/<id>/download, a 60 s
// signed link), in batches of about 150 MB (lib/save-batches.ts). One tap fetches the batch and opens the share sheet
// (owner, 27 Dec). A browser opens the sheet only shortly after a tap, so if the fetch took too long it refuses and the
// button asks for one more tap; each further batch is one tap. Nothing is fetched before a tap. Where the share sheet can't take the files (some Android browsers, or HEIC there), they
// download one by one instead. Saved photos are remembered on this phone: when everything is saved the button says so
// where it happened; if some are saved (a refresh halfway, or new uploads later), it offers only the others.
// The device decides the method (1.8w, lib/device.ts): Android downloads straight away. A download is never called
// "Saved" (owner, 27 Dec), and if an iPhone fell back to downloading it says the photos went to Files, not Photos.
// Downloads aren't remembered as saved.
// 1.8yc (owner, 1 Jan, ADR-0024 amendment): the bar's button follows the computer's standard. `Save (20)` on an iPhone,
// `Download (20)` on Android (the count is what will be saved; a batch that needs another tap reads `Save (31–60)`),
// flex-1 so its size never changes. The words stay while it works; a fill grows behind them (exact: photos got of the
// batch), then completes and fades and the icon is a tick for 3 s. Problems are a line on the Select row (save-note.tsx),
// never in the button. With everything already saved, pressing asks first ("Save them again?"). The photo viewer
// (it passes `label`) keeps its own wording inside its button.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/button";
import { KeepItButton, useConfirm } from "@/components/confirm";
import { batchRange, saveBatches } from "@/lib/save-batches";
import { useSaveMethod } from "./by-device";
import { clearSaveNote, publishSaveNote } from "./save-note";

export type SavePhoto = { id: string; name: string | null; bytes: number | null; mime: string | null };

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const PhoneIcon = () => <svg {...icon}><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M12 8v6M9.5 11.5 12 14l2.5-2.5" /></svg>;
const DownIcon = () => <svg {...icon}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" /></svg>;
const Tick = () => <svg {...icon} strokeWidth={2.6}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
const TickPop = () => <svg {...icon} strokeWidth={2.6} className="dl-pop"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
const TICK_MS = 3000; // how long the tick stays before the icon is back

// The bar's button face: the icon and "Save (20)" / "Download (20)", the label centred, digits of equal width. `count` is a
// number or a range like "31–60".
function Face({ verb, count, icon }: { verb: string; count: string | number; icon: React.ReactNode }) {
  return <span className="relative flex min-w-0 items-center justify-center gap-2 tabular-nums">{icon}<span className="truncate">{verb} ({count})</span></span>;
}

// With nothing ticked in Select mode: a greyed-out "Save (0)" / "Download (0)" (it replaces "Tick photos to save them").
export function SelectZero() {
  const download = useSaveMethod() === "download";
  return (
    <Button kind="secondary" disabled aria-label={`${download ? "Download" : "Save"} 0 ticked photos`} className="min-w-0 flex-1 whitespace-nowrap max-lg:px-3">
      <Face verb={download ? "Download" : "Save"} count={0} icon={download ? <DownIcon /> : <PhoneIcon />} />
    </Button>
  );
}
const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/heif": "heif", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/tiff": "tiff" };

// What this phone has saved, per event: photo ids in localStorage. A convenience only (cleared site data just shows
// the Save button again), so every read and write is guarded.
const key = (eventId: string) => `saved-photos:${eventId}`;
function readSaved(eventId: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(key(eventId)) ?? "[]") as string[]); } catch { return new Set(); }
}
function addSaved(eventId: string, ids: string[]) {
  try { const s = readSaved(eventId); ids.forEach((id) => s.add(id)); localStorage.setItem(key(eventId), JSON.stringify([...s])); } catch { /* not kept */ }
  // The bar's button and the Select bar's are separate instances: tell the others to read again.
  window.dispatchEvent(new Event("saved-photos"));
}

const noop = () => () => {};
function canShareFiles(): boolean {
  try {
    return typeof navigator.share === "function" && typeof navigator.canShare === "function"
      && navigator.canShare({ files: [new File([new Uint8Array(1)], "test.jpg", { type: "image/jpeg" })] });
  } catch { return false; }
}

async function fetchFile(p: SavePhoto, signal: AbortSignal): Promise<File> {
  const res = await fetch(`/api/photos/${p.id}/download`, { signal });
  // Signed out (an expired session): the route sends the browser to sign in.
  if (res.redirected && new URL(res.url).pathname === "/signin") throw new Error("signed-out");
  const type = res.headers.get("content-type") ?? "";
  // A photo that's gone or not allowed is redirected to the event page (HTML), never an image.
  if (!res.ok || !type.startsWith("image/")) throw new Error("not a photo");
  const blob = await res.blob();
  const mime = type.split(";")[0] || p.mime || "image/jpeg";
  const name = p.name ?? `photo-${p.id.slice(0, 8)}.${EXT[mime] ?? "jpg"}`;
  return new File([blob], name, { type: mime });
}

type Phase = { k: "idle" } | { k: "preparing"; i: number; got: number; of: number } | { k: "ready"; i: number } | { k: "failed"; i: number } | { k: "done" };

// The parent remounts this per scope (key: everyone, a person, or Select), so a run in progress is never mixed with
// another album; within a scope new photos (the 3 s refresh) don't interrupt it.
export function SaveToPhone({ eventId, photos, whose = "", label, downloadLabel, className = "", selection = false, onDone }: {
  eventId: string; photos: SavePhoto[];
  // whose: "" (everyone), "your " or "Mia’s " (a person's filter); only for the accessible name.
  whose?: string;
  // label, downloadLabel: the photo viewer's own wording inside its button ("Save to phone" / "Download photo"); without them
  // this is the bar's button.
  label?: string; downloadLabel?: string; className?: string;
  // Select mode (owner, 27 Dec): save exactly the ticked photos, then onDone (the grid leaves Select mode).
  selection?: boolean; onDone?: () => void;
}) {
  const viewer = label !== undefined;
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const downloadOnly = useSaveMethod() === "download";
  // How the last run ended up: through the share sheet, or as plain downloads (Android, or a fallback).
  const [via, setVia] = useState<"share" | "download">("share");
  const [savedTick, setSavedTick] = useState(0);
  // What this phone has saved (read in render; savedTick re-reads after a save). Empty on the server and while hydrating.
  const saved = useMemo(() => (hydrated ? readSaved(eventId) : new Set<string>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hydrated, eventId, savedTick]);
  useEffect(() => {
    const again = () => setSavedTick((t) => t + 1);
    window.addEventListener("saved-photos", again);
    return () => window.removeEventListener("saved-photos", again);
  }, []);
  const unsaved = selection ? photos : photos.filter((p) => !saved.has(p.id));
  const allSaved = !selection && hydrated && photos.length > 0 && unsaved.length === 0;
  const [run, setRun] = useState<SavePhoto[][]>([]); // the batches being saved now
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const [note, setNote] = useState("");
  const [failedSignedOut, setFailedSignedOut] = useState(false);
  const [ticked, setTicked] = useState(false); // the tick after a finished run
  const files = useRef<File[]>([]);
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const share = useRef<boolean | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const again = useConfirm({ returnFocus: () => buttonRef.current });
  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort(); files.current = []; if (!viewer) clearSaveNote(true); }; }, [viewer]);
  const total = run.flat().length;
  const markSaved = (ids: string[]) => addSaved(eventId, ids); // the event re-reads it in every instance, this one too
  const finish = () => { setPhase({ k: "done" }); setNote(""); setRun([]); setTicked(true); onDone?.(); };
  // A problem: a line on the Select row for the bar's button; in the viewer it is only read out (the viewer's own button text says it).
  const problem = (text: string, kind: "error" | "note" = "note", lingerMs = 0) => {
    if (viewer) setNote(text); else { setNote(""); publishSaveNote({ text, kind }, lingerMs); }
  };
  // The tick goes back to the icon after a few seconds.
  useEffect(() => {
    if (!ticked) return;
    const t = setTimeout(() => setTicked(false), TICK_MS);
    return () => clearTimeout(t);
  }, [ticked]);
  // The fill: exact while photos arrive (got of the batch), complete and fading when done, empty otherwise. It never shrinks within a batch.
  const got = phase.k === "preparing" ? phase.got : 0;
  const of = phase.k === "preparing" ? phase.of : 0;
  useEffect(() => {
    const el = fillRef.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (phase.k === "preparing") {
      if (got === 0) { el.style.transition = "none"; el.style.width = "0"; el.style.opacity = "1"; void el.offsetWidth; }
      el.style.transition = still ? "none" : "width 0.25s ease-out";
      el.style.opacity = "1";
      el.style.width = `${(100 * got) / Math.max(of, 1)}%`;
      return;
    }
    if (phase.k !== "done") { el.style.transition = "none"; el.style.width = "0"; return; }
    el.style.transition = still ? "none" : "width 0.2s ease-out, opacity 0.3s ease 0.2s";
    el.style.width = "100%"; el.style.opacity = "0";
    // After the complete-and-fade (0.2 s + 0.3 s delay, about 0.5 s) the fill is put back to empty, unseen, ready for the next run.
    const t = setTimeout(() => { el.style.transition = "none"; el.style.width = "0"; }, still ? 0 : 600);
    return () => clearTimeout(t);
  }, [phase.k, got, of]);

  // Fetch batch i. Returns true when its files are ready.
  async function prepare(batches: SavePhoto[][], i: number): Promise<boolean> {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    const n = batches.flat().length;
    setPhase({ k: "preparing", i, got: 0, of: batches[i].length });
    setNote(`Getting ${plural(batches[i].length)}${batches.length > 1 ? ` (${n} in all)` : ""}…`);
    const out: File[] = [];
    try {
      for (const p of batches[i]) {
        out.push(await fetchFile(p, ac.signal));
        setPhase({ k: "preparing", i, got: out.length, of: batches[i].length });
      }
    } catch (e) {
      if (ac.signal.aborted || !alive.current) return false;
      const signedOut = (e as Error).message === "signed-out";
      setFailedSignedOut(signedOut);
      setPhase({ k: "failed", i });
      problem(signedOut ? "You’re signed out. Sign in again, then try again." : "Couldn’t get them. Check the connection and try again.", "error");
      return false;
    }
    files.current = out;
    return true;
  }

  // Open the share sheet for batch i. Straight after the fetch the tap usually still counts, so one tap is enough; if
  // the browser says it no longer does (NotAllowedError: the fetch took too long), the button asks for one more tap.
  async function openSheet(batches: SavePhoto[][], i: number) {
    const batch = files.current;
    let can = false;
    try { can = navigator.canShare({ files: batch }); } catch { can = false; }
    // A browser that refuses these files (an Android one with HEIC, say) downloads them instead, this batch and the rest.
    if (!can) return void downloadFrom(batches, i);
    try {
      await navigator.share({ files: batch });
    } catch (e) {
      const name = (e as DOMException).name;
      setPhase({ k: "ready", i });
      if (name === "AbortError") { problem("Not saved. Tap Save to open the share sheet again."); return; }
      if (name === "NotAllowedError") { problem("Tap Save to open the share sheet."); return; }
      return void downloadFrom(batches, i);
    }
    files.current = [];
    markSaved(batches[i].map((p) => p.id));
    if (i + 1 < batches.length) {
      const [a, b] = batchRange(batches, i + 1);
      if (await prepare(batches, i + 1)) { setPhase({ k: "ready", i: i + 1 }); setNote(`${a - 1} saved. Next: ${a === b ? a : `${a}–${b}`}.`); }
    } else finish();
  }

  // Plain downloads, one by one (the browser may ask once to allow several), from batch i on. Stops if the page goes.
  async function downloadFrom(batches: SavePhoto[][], i: number) {
    share.current = false;
    files.current = [];
    setVia("download");
    const list = batches.slice(i).flat();
    setPhase({ k: "preparing", i, got: 0, of: list.length });
    setNote(`Downloading ${plural(list.length)}…`);
    for (const [n, p] of list.entries()) {
      if (!alive.current) return;
      const a = document.createElement("a");
      a.href = `/api/photos/${p.id}/download`;
      a.download = "";
      document.body.append(a);
      a.click();
      a.remove();
      setPhase({ k: "preparing", i, got: n + 1, of: list.length });
      await new Promise((r) => setTimeout(r, 600));
    }
    if (!alive.current) return;
    finish();
    // The Files line outlasts the button when Select mode ends with it.
    if (!downloadOnly) problem("They went to Files, not Photos. This browser can’t save to Photos.", "note", selection ? 10_000 : 0);
    setNote(`Download started: ${plural(list.length)}.`);
  }

  async function start() {
    setTicked(false);
    clearSaveNote();
    if (phase.k === "preparing") return;
    if (phase.k === "ready") return void openSheet(run, phase.i);
    // A new run (or a retry after a failed fetch): fetch, then open the share sheet in the same tap.
    const batches = phase.k === "failed" ? run : saveBatches(allSaved ? photos : unsaved);
    const i = phase.k === "failed" ? phase.i : 0;
    setRun(batches);
    setVia("share");
    share.current ??= !downloadOnly && canShareFiles();
    if (!share.current) return void downloadFrom(batches, i);
    if (await prepare(batches, i)) await openSheet(batches, i);
  }
  // Saving what is all saved already asks first (the bar's button only).
  function tap() {
    if (phase.k === "preparing") return;
    if (!viewer && allSaved && (phase.k === "idle" || phase.k === "done")) { again.ask(); return; }
    void start();
  }
  useEffect(() => {
    if (!again.armed) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") again.cancel(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [again.armed, again.cancel]);

  if (photos.length === 0) return <p className={`basis-full text-center text-sm text-ink-2 ${className}`}>Nothing to {downloadOnly ? "download" : "save"} yet</p>;
  const busy = phase.k === "preparing";
  const working = phase.k === "ready" || phase.k === "preparing" || phase.k === "failed";

  if (viewer) {
    const [a, b] = run.length > 0 && working ? batchRange(run, phase.i) : [1, photos.length];
    const resting = phase.k === "idle" || phase.k === "done";
    const downloaded = phase.k === "done" && via === "download";
    const text = busy && via === "download" ? `Downloading… ${phase.got} of ${phase.of}`
      : busy ? `Getting ${phase.of === 1 ? "photo" : "photos"}… ${phase.got} of ${phase.of}`
      : phase.k === "ready" ? (run.length === 1 ? `Tap to save ${plural(total)}` : a === b ? `Tap to save photo ${a}` : `Tap to save photos ${a}–${b}`)
      : phase.k === "failed" ? (failedSignedOut ? "Signed out · sign in again" : "Couldn’t get them · try again")
      : downloaded ? (downloadOnly ? "Download started" : "Download started (in Files)")
      : phase.k === "done" ? "Saved"
      : downloadOnly ? downloadLabel : label;
    const done = resting && (downloaded || phase.k === "done");
    return (
      <>
        <p role="status" className="sr-only">{note}</p>
        <Button kind={phase.k === "ready" ? "onDark" : "onDarkSave"} onClick={tap} aria-disabled={busy || undefined}
          className={`min-w-0 flex-1 whitespace-nowrap max-lg:px-3 ${busy ? "opacity-60" : ""} ${className}`}>
          {done ? <Tick /> : downloadOnly ? <DownIcon /> : <PhoneIcon />}<span className="min-w-0 truncate">{text}</span>
        </Button>
      </>
    );
  }

  // The bar's button. The count is what pressing it saves: everything shown, the ticked photos, or the ones not saved yet;
  // a batch that needs its own tap reads as a range. Once a run has started the words stay as they were.
  const verb = downloadOnly ? "Download" : "Save";
  const atBatch = run.length > 1 && working && (phase.i > 0 || phase.k === "ready");
  const [a, b] = run.length > 0 && working ? batchRange(run, phase.i) : [1, photos.length];
  const count = busy && via === "download" ? phase.of : atBatch ? (a === b ? `${a}` : `${a}–${b}`)
    : run.length > 0 && working ? total : allSaved ? photos.length : unsaved.length;
  const n = typeof count === "number" ? count : b - a + 1;
  const where = downloadOnly ? "" : " to your phone";
  const name = selection ? `${verb} ${n} ticked ${n === 1 ? "photo" : "photos"}${where}`
    : atBatch ? `${verb} ${a === b ? `photo ${a}` : `photos ${a}–${b}`}${where}`
    : run.length === 0 && allSaved ? `${verb} all ${whose}${plural(n)}${whose ? "" : where} again`
    : run.length === 0 && unsaved.length < photos.length ? `${verb} ${whose ? `${whose}${plural(n)} not yet saved` : `the ${plural(n)} not yet saved${where}`}`
    : `${verb} ${whose}${plural(n)}${whose ? "" : where}`;
  return (
    <>
      {/* Read out, not shown: the button's own words never change, so the bar never changes size (owner, 27 Dec). */}
      <p role="status" className="sr-only">{note}</p>
      {again.armed && allSaved && (
        // Above the bar, out of its layout, so nothing in the bar moves.
        <div role="group" aria-label="Save again?" className="absolute inset-x-0 bottom-full z-[1] flex flex-wrap items-center gap-2 border-t border-rule bg-table px-[14px] py-3">
          <p className="basis-full text-base">All {photos.length} are already in your Photos. Save them again?</p>
          <Button kind="main" autoFocus onClick={() => { again.reset(); void start(); }}>Save again</Button>
          <KeepItButton kind="secondary" onClick={again.cancel} />
        </div>
      )}
      <Button ref={buttonRef} kind="secondary" onClick={tap} aria-disabled={busy || undefined} aria-busy={busy || undefined} aria-label={name}
        data-state={ticked ? "done" : undefined}
        className={`relative min-w-0 flex-1 overflow-hidden whitespace-nowrap max-lg:px-3 ${busy ? "!opacity-100" : ""} ${className}`}>
        <span ref={fillRef} data-testid="save-fill" aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-0 bg-ink/15" />
        <Face verb={verb} count={count} icon={ticked ? <TickPop /> : downloadOnly ? <DownIcon /> : <PhoneIcon />} />
      </Button>
    </>
  );
}
