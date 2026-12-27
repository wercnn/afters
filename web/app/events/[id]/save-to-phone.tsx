"use client";
// Save to phone (1.6lb, owner picks 27 Dec, ADR-0023): on a phone the originals go straight to Photos through the share
// sheet instead of a zip. They are fetched through the access-checked download route (/api/photos/<id>/download, a 60 s
// signed link), in batches of about 150 MB (lib/save-batches.ts). A browser opens the share sheet only straight after a
// tap, so each batch is one tap: the first tap gets batch 1 ready, the next opens the sheet, and once the sheet closes
// the next batch is fetched. Where the share sheet can't take the files (some Android browsers, or HEIC there), they
// download one by one instead. Saved photos are remembered on this phone: when everything is saved the button says so
// where it happened (owner pick A), "✓ Saved all 46 · save again"; if some are saved (a refresh halfway, or new
// uploads later), it offers only the others.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { batchRange, saveBatches } from "@/lib/save-batches";

export type SavePhoto = { id: string; name: string | null; bytes: number | null; mime: string | null };

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const PhoneIcon = () => <svg {...icon}><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M12 8v6M9.5 11.5 12 14l2.5-2.5" /></svg>;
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
export function SaveToPhone({ eventId, photos, label, className = "", prefetch = false }: {
  eventId: string; photos: SavePhoto[]; label: string; className?: string;
  // Select mode: start fetching the ticked photos as they are ticked, so one tap opens the share sheet (owner, 27 Dec).
  prefetch?: boolean;
}) {
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const [savedTick, setSavedTick] = useState(0);
  // What this phone has saved (read in render; savedTick re-reads after a save). Empty on the server and while hydrating.
  const saved = useMemo(() => (hydrated ? readSaved(eventId) : new Set<string>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hydrated, eventId, savedTick]);
  const unsaved = photos.filter((p) => !saved.has(p.id));
  const allSaved = hydrated && photos.length > 0 && unsaved.length === 0;
  const [run, setRun] = useState<SavePhoto[][]>([]); // the batches being saved now
  const [rawPhase, setPhase] = useState<Phase>({ k: "idle" });
  const [runFor, setRunFor] = useState(""); // the ids a prefetched run was made for
  const [note, setNote] = useState("");
  const [failedSignedOut, setFailedSignedOut] = useState(false);
  const files = useRef<File[]>([]);
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const share = useRef<boolean | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort(); files.current = []; }; }, []);
  const total = run.flat().length;
  const idsKey = photos.map((p) => p.id).join(",");
  // In Select mode a run made for an earlier selection is never shared: until the new one is fetched, start from idle.
  const phase: Phase = prefetch && runFor !== idsKey && rawPhase.k !== "done" ? { k: "idle" } : rawPhase;
  // The selection now (for code that resumes after the share sheet closes).
  const currentKey = useRef(idsKey);
  useEffect(() => { currentKey.current = idsKey; }, [idsKey]);
  useEffect(() => {
    if (!prefetch || photos.length === 0) return;
    // A short pause so a quick run of ticks fetches once; not when everything ticked is already on this phone.
    const t = setTimeout(() => {
      // Only the ticked photos this phone hasn't saved yet, so nothing lands in Photos twice.
      const have = readSaved(eventId);
      const todo = photos.filter((p) => !have.has(p.id));
      if (todo.length === 0) return;
      share.current ??= canShareFiles();
      if (!share.current) return;
      const batches = saveBatches(todo);
      setRun(batches);
      setRunFor(photos.map((p) => p.id).join(","));
      void prepare(batches, 0);
    }, 400);
    return () => { clearTimeout(t); abort.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefetch, idsKey]);
  const markSaved = (ids: string[]) => { addSaved(eventId, ids); setSavedTick((t) => t + 1); };
  const finish = () => { setPhase({ k: "done" }); setNote(""); setRun([]); };

  async function prepare(batches: SavePhoto[][], i: number) {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    const [a, b] = batchRange(batches, i);
    const n = batches.flat().length;
    setPhase({ k: "preparing", i, got: 0, of: batches[i].length });
    setNote(batches.length === 1 ? `Getting ${plural(n)} ready…` : a === b ? `Getting photo ${a} of ${n} ready…` : `Getting photos ${a}–${b} of ${n} ready…`);
    const out: File[] = [];
    try {
      for (const p of batches[i]) {
        out.push(await fetchFile(p, ac.signal));
        setPhase({ k: "preparing", i, got: out.length, of: batches[i].length });
      }
    } catch (e) {
      if (ac.signal.aborted || !alive.current) return;
      setFailedSignedOut((e as Error).message === "signed-out");
      setPhase({ k: "failed", i });
      setNote((e as Error).message === "signed-out" ? "You’re signed out. Sign in again, then try again." : "Couldn’t get all the photos. Check the connection and try again.");
      return;
    }
    files.current = out;
    setPhase({ k: "ready", i });
    setNote(i === 0 ? "Ready. Tap to open the share sheet, then choose “Save”." : `${a - 1} of ${n} saved. Next: ${a === b ? a : `${a}–${b}`}.`);
  }

  async function openSheet(i: number) {
    const batch = files.current;
    // canShare is synchronous, so the tap still counts for share(). A browser that refuses these files (an Android one
    // with HEIC, say) downloads them instead, this batch and the rest.
    let can = false;
    try { can = navigator.canShare({ files: batch }); } catch { can = false; }
    if (!can) return void downloadFrom(run, i);
    try {
      await navigator.share({ files: batch }); // straight from the tap: nothing awaited before it
    } catch (e) {
      if ((e as DOMException).name === "AbortError") { setNote("Not saved. Tap to open the share sheet again."); return; }
      return void downloadFrom(run, i);
    }
    markSaved(run[i].map((p) => p.id));
    // In Select mode the selection may have changed while the sheet was open: leave the new selection's files alone.
    if (prefetch && currentKey.current !== runFor) return;
    files.current = [];
    if (i + 1 < run.length) void prepare(run, i + 1);
    else finish();
  }

  // Plain downloads, one by one (the browser may ask once to allow several), from batch i on. Stops if the page goes.
  async function downloadFrom(batches: SavePhoto[][], i: number) {
    share.current = false;
    files.current = [];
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
      markSaved([p.id]);
      setPhase({ k: "preparing", i, got: n + 1, of: list.length });
      await new Promise((r) => setTimeout(r, 600));
    }
    if (alive.current) finish();
  }

  function tap() {
    if (phase.k === "preparing") return;
    if (phase.k === "ready") return void openSheet(phase.i);
    if (phase.k === "failed") return void prepare(run, phase.i);
    // A new run: everything again if all is saved ("save again"), otherwise only what this phone hasn't saved.
    const batches = saveBatches(allSaved ? photos : unsaved);
    setRun(batches);
    setRunFor(idsKey);
    share.current ??= canShareFiles();
    void (share.current ? prepare(batches, 0) : downloadFrom(batches, 0));
  }

  if (photos.length === 0) return <p className={`basis-full text-center text-sm text-ink-2 ${className}`}>Nothing to save yet</p>;
  const busy = phase.k === "preparing";
  const [a, b] = run.length > 0 && (phase.k === "ready" || phase.k === "preparing" || phase.k === "failed") ? batchRange(run, phase.i) : [1, photos.length];
  const resting = phase.k === "idle" || phase.k === "done";
  const text = busy ? `Getting ${phase.of === 1 ? "photo" : "photos"}… ${phase.got} of ${phase.of}`
    : phase.k === "ready" ? (run.length === 1 ? `Tap to save ${plural(total)}` : a === b ? `Tap to save photo ${a}` : `Tap to save photos ${a}–${b}`)
    : phase.k === "failed" ? (failedSignedOut ? "Signed out · sign in again" : "Couldn’t get them · try again")
    : allSaved ? `Saved all ${photos.length} · save again`
    : hydrated && unsaved.length < photos.length ? `Save the other ${plural(unsaved.length)}`
    : label;
  const done = resting && allSaved;
  return (
    <>
      {/* Read out, not shown: the button's own text says what is happening, so the bar never changes height (owner, 27 Dec). */}
      <p role="status" className="sr-only">{note}</p>
      <button type="button" onClick={tap} aria-disabled={busy || undefined}
        className={`btn ${phase.k === "ready" ? "btn-primary" : "btn-secondary"} min-w-0 flex-1 whitespace-nowrap max-lg:px-3 ${busy ? "opacity-60" : ""} ${className}`}>
        {done ? <Tick /> : <PhoneIcon />}<span className="min-w-0 truncate">{text}</span>
      </button>
    </>
  );
}
