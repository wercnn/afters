"use client";
// Save to phone (1.6lb, owner picks 27 Dec, ADR-0023): on a phone the originals go straight to Photos through the share
// sheet instead of a zip. They are fetched through the access-checked download route (/api/photos/<id>/download, a 60 s
// signed link), in batches of about 150 MB (lib/save-batches.ts). One tap fetches the batch and opens the share sheet
// (owner, 27 Dec). A browser opens the sheet only shortly after a tap, so if the fetch took too long it refuses and the
// button asks for one more tap; each further batch is one tap. Nothing is fetched before a tap. Where the share sheet can't take the files (some Android browsers, or HEIC there), they
// download one by one instead. Saved photos are remembered on this phone: when everything is saved the button says so
// where it happened (owner pick A), "✓ Saved all 46 · save again"; if some are saved (a refresh halfway, or new
// uploads later), it offers only the others.
// The device decides the method (1.8w, lib/device.ts): Android downloads straight away, with its own label
// ("Download 6 photos"). A download is never called "Saved" (owner, 27 Dec): it ends on "Download started", and if an
// iPhone fell back to downloading it says the photos went to Files, not Photos. Downloads aren't remembered as saved.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/button";
import { batchRange, saveBatches } from "@/lib/save-batches";
import { useSaveMethod } from "./by-device";

export type SavePhoto = { id: string; name: string | null; bytes: number | null; mime: string | null };

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const PhoneIcon = () => <svg {...icon}><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M12 8v6M9.5 11.5 12 14l2.5-2.5" /></svg>;
const DownIcon = () => <svg {...icon}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" /></svg>;
const Tick = () => <svg {...icon} strokeWidth={2.6}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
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
export function SaveToPhone({ eventId, photos, label, downloadLabel, className = "", onDark = false, selection = false, onDone }: {
  // label: on an iPhone or iPad ("Save 6 photos to your phone"); downloadLabel: on Android ("Download 6 photos").
  eventId: string; photos: SavePhoto[]; label: string; downloadLabel: string; className?: string; onDark?: boolean;
  // Select mode (owner, 27 Dec): save exactly the ticked photos, then onDone (the grid leaves Select mode).
  selection?: boolean; onDone?: () => void;
}) {
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const downloadOnly = useSaveMethod() === "download";
  // How the last run ended up: through the share sheet, or as plain downloads (Android, or a fallback).
  const [via, setVia] = useState<"share" | "download">("share");
  const [savedTick, setSavedTick] = useState(0);
  // What this phone has saved (read in render; savedTick re-reads after a save). Empty on the server and while hydrating.
  const saved = useMemo(() => (hydrated ? readSaved(eventId) : new Set<string>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hydrated, eventId, savedTick]);
  const unsaved = selection ? photos : photos.filter((p) => !saved.has(p.id));
  const allSaved = !selection && hydrated && photos.length > 0 && unsaved.length === 0;
  const [run, setRun] = useState<SavePhoto[][]>([]); // the batches being saved now
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const [note, setNote] = useState("");
  const [failedSignedOut, setFailedSignedOut] = useState(false);
  const files = useRef<File[]>([]);
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const share = useRef<boolean | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort(); files.current = []; }; }, []);
  const total = run.flat().length;
  const markSaved = (ids: string[]) => { addSaved(eventId, ids); setSavedTick((t) => t + 1); };
  const finish = () => { setPhase({ k: "done" }); setNote(""); setRun([]); onDone?.(); };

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
      setFailedSignedOut((e as Error).message === "signed-out");
      setPhase({ k: "failed", i });
      setNote((e as Error).message === "signed-out" ? "You’re signed out. Sign in again, then try again." : "Couldn’t get all the photos. Check the connection and try again.");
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
      if (name === "AbortError") { setNote("Not saved. Tap to open the share sheet again."); return; }
      if (name === "NotAllowedError") { setNote("Ready. Tap to open the share sheet, then choose “Save”."); return; }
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
    setNote(downloadOnly ? `Download started: ${plural(list.length)}.`
      : `Download started: ${plural(list.length)}. This browser couldn’t save to Photos, so they went to Files instead.`);
  }

  async function tap() {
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

  if (photos.length === 0) return <p className={`basis-full text-center text-sm text-ink-2 ${className}`}>Nothing to {downloadOnly ? "download" : "save"} yet</p>;
  const busy = phase.k === "preparing";
  const [a, b] = run.length > 0 && (phase.k === "ready" || phase.k === "preparing" || phase.k === "failed") ? batchRange(run, phase.i) : [1, photos.length];
  const resting = phase.k === "idle" || phase.k === "done";
  const downloaded = phase.k === "done" && via === "download";
  const text = busy && via === "download" ? `Downloading… ${phase.got} of ${phase.of}`
    : busy ? `Getting ${phase.of === 1 ? "photo" : "photos"}… ${phase.got} of ${phase.of}`
    : phase.k === "ready" ? (run.length === 1 ? `Tap to save ${plural(total)}` : a === b ? `Tap to save photo ${a}` : `Tap to save photos ${a}–${b}`)
    : phase.k === "failed" ? (failedSignedOut ? "Signed out · sign in again" : "Couldn’t get them · try again")
    : downloaded ? (downloadOnly ? "Download started" : "Download started (in Files)")
    : selection && phase.k === "done" ? "Saved"
    : allSaved ? `Saved all ${photos.length} · save again`
    : hydrated && unsaved.length < photos.length ? `Save the other ${plural(unsaved.length)}`
    : downloadOnly ? downloadLabel : label;
  const done = resting && (downloaded || allSaved || (selection && phase.k === "done"));
  return (
    <>
      {/* Read out, not shown: the button's own text says what is happening, so the bar never changes height (owner, 27 Dec). */}
      <p role="status" className="sr-only">{note}</p>
      <Button kind={onDark ? (phase.k === "ready" ? "onDark" : "onDarkSave") : phase.k === "ready" ? "main" : "secondary"} onClick={tap} aria-disabled={busy || undefined}
        className={`min-w-0 flex-1 whitespace-nowrap max-lg:px-3 ${busy ? "opacity-60" : ""} ${className}`}>
        {done ? <Tick /> : downloadOnly ? <DownIcon /> : <PhoneIcon />}<span className="min-w-0 truncate">{text}</span>
      </Button>
    </>
  );
}
