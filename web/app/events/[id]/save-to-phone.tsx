"use client";
// Save to phone (1.6lb, owner picks 27 Dec): on a phone the originals go straight to Photos through the share sheet
// instead of a zip. The photos are fetched through the access-checked download route (/api/photos/<id>/download, a 60 s
// signed link), in batches of about 150 MB (lib/save-batches.ts). A browser only opens the share sheet straight after
// a tap, so each batch is one tap: the first tap gets batch 1 ready, the next opens the sheet, and while the viewer
// looks at the sheet the next batch is fetched. Where the share sheet can't take files (some Android browsers), the
// photos download one by one instead. When everything is saved the button says so, where it happened (owner pick A):
// "✓ Saved all 46 · save again", remembered on this phone only.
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
// savedTick only makes the snapshot change after this component saves something.
function savedAll(eventId: string, ids: string[], savedTick: number): boolean {
  void savedTick;
  const s = readSaved(eventId);
  return ids.length > 0 && ids.every((id) => s.has(id));
}

function canShareFiles(): boolean {
  try {
    return typeof navigator.share === "function" && typeof navigator.canShare === "function"
      && navigator.canShare({ files: [new File([new Uint8Array(1)], "test.jpg", { type: "image/jpeg" })] });
  } catch { return false; }
}

async function fetchFile(p: SavePhoto, signal: AbortSignal): Promise<File> {
  const res = await fetch(`/api/photos/${p.id}/download`, { signal });
  const type = res.headers.get("content-type") ?? "";
  // A photo that's gone or not allowed is redirected to the event page (HTML), never an image.
  if (!res.ok || !type.startsWith("image/")) throw new Error("not a photo");
  const blob = await res.blob();
  const mime = type.split(";")[0] || p.mime || "image/jpeg";
  const name = p.name ?? `photo-${p.id.slice(0, 8)}.${EXT[mime] ?? "jpg"}`;
  return new File([blob], name, { type: mime });
}

type Phase = { k: "idle" } | { k: "preparing"; i: number; got: number } | { k: "ready"; i: number } | { k: "failed"; i: number } | { k: "done" };

export function SaveToPhone({ eventId, photos, label, className = "" }: {
  eventId: string; photos: SavePhoto[]; label: string; className?: string;
}) {
  // Parents rebuild the list on every render (and every 3 s refresh), so everything keys on the ids, not the array.
  const idsKey = photos.map((p) => p.id).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const batches = useMemo(() => saveBatches(photos), [idsKey]);
  const ids = useMemo(() => (idsKey ? idsKey.split(",") : []), [idsKey]);
  // State belongs to one set of photos: a different set (a filter, a new upload) starts over at "idle".
  const [st, setSt] = useState<{ key: string; phase: Phase; note: string }>({ key: idsKey, phase: { k: "idle" }, note: "" });
  const phase: Phase = st.key === idsKey ? st.phase : { k: "idle" };
  const note = st.key === idsKey ? st.note : "";
  const setPhase = (p: Phase) => setSt((s) => ({ key: idsKey, phase: p, note: s.key === idsKey ? s.note : "" }));
  const setNote = (n: string) => setSt((s) => ({ key: idsKey, phase: s.key === idsKey ? s.phase : { k: "idle" }, note: n }));
  // Saved before on this phone: false on the server and while hydrating, then the stored answer.
  const [savedTick, setSavedTick] = useState(0);
  const alreadySaved = useSyncExternalStore(noop, () => savedAll(eventId, ids, savedTick), () => false);
  const files = useRef<File[]>([]);
  const abort = useRef<AbortController | null>(null);
  const share = useRef<boolean | null>(null);
  // A different set of photos, or leaving the page, drops what was being fetched.
  useEffect(() => () => { abort.current?.abort(); files.current = []; }, [idsKey]);

  async function prepare(i: number) {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    const [a, b] = batchRange(batches, i);
    setPhase({ k: "preparing", i, got: 0 });
    setNote(batches.length === 1 ? `Getting ${plural(photos.length)} ready…` : a === b ? `Getting photo ${a} of ${photos.length} ready…` : `Getting photos ${a}–${b} of ${photos.length} ready…`);
    const out: File[] = [];
    try {
      for (const p of batches[i]) {
        out.push(await fetchFile(p, ac.signal));
        setPhase({ k: "preparing", i, got: out.length });
      }
    } catch {
      if (ac.signal.aborted) return;
      setPhase({ k: "failed", i });
      setNote("Couldn’t get all the photos. Check the connection and try again.");
      return;
    }
    files.current = out;
    setPhase({ k: "ready", i });
    setNote(i === 0 ? "Ready. Tap to open the share sheet, then choose “Save”." : `${a - 1} of ${photos.length} saved. Next: ${a === b ? a : `${a}–${b}`}.`);
  }

  async function openSheet(i: number) {
    const batch = files.current;
    try {
      await navigator.share({ files: batch }); // straight from the tap: nothing awaited before it
    } catch (e) {
      const name = (e as DOMException).name;
      setNote(name === "AbortError" ? "Not saved. Tap to open the share sheet again." : "The share sheet didn’t open. Tap to try again.");
      return;
    }
    files.current = [];
    addSaved(eventId, batches[i].map((p) => p.id));
    if (i + 1 < batches.length) void prepare(i + 1);
    else { setPhase({ k: "done" }); setNote(""); setSavedTick((t) => t + 1); }
  }

  // No share sheet for files: plain downloads, one by one (the browser may ask once to allow several).
  async function downloadAll() {
    setPhase({ k: "preparing", i: 0, got: 0 });
    setNote(`Downloading ${plural(photos.length)}…`);
    for (const [n, p] of photos.entries()) {
      const a = document.createElement("a");
      a.href = `/api/photos/${p.id}/download`;
      a.download = "";
      document.body.append(a);
      a.click();
      a.remove();
      setPhase({ k: "preparing", i: 0, got: n + 1 });
      await new Promise((r) => setTimeout(r, 600));
    }
    addSaved(eventId, ids);
    setPhase({ k: "done" });
    setNote("");
    setSavedTick((t) => t + 1);
  }

  function tap() {
    if (phase.k === "preparing") return;
    if (phase.k === "ready") return void openSheet(phase.i);
    share.current ??= canShareFiles();
    if (!share.current) return void downloadAll();
    void prepare(phase.k === "failed" ? phase.i : 0);
  }

  if (photos.length === 0) return <p className={`basis-full text-center text-sm text-ink-2 ${className}`}>Nothing to save yet</p>;
  const [a, b] = phase.k === "ready" || phase.k === "preparing" || phase.k === "failed" ? batchRange(batches, phase.i) : [1, photos.length];
  const busy = phase.k === "preparing";
  const done = phase.k === "done" || (phase.k === "idle" && alreadySaved);
  const text = busy ? `${phase.got} of ${b - a + 1}…`
    : phase.k === "ready" ? (batches.length === 1 ? `Save ${plural(photos.length)} now` : a === b ? `Save photo ${a}` : `Save photos ${a}–${b}`)
    : phase.k === "failed" ? "Try again"
    : done ? `Saved all ${photos.length} · save again`
    : label;
  return (
    <>
      {note && <p role="status" className="basis-full order-first text-center text-sm text-ink-2">{note}</p>}
      <button type="button" onClick={tap} aria-disabled={busy || undefined}
        className={`btn ${phase.k === "ready" ? "btn-primary" : "btn-secondary"} min-w-0 flex-1 whitespace-nowrap max-lg:px-3 ${busy ? "opacity-60" : ""} ${className}`}>
        {done ? <Tick /> : <PhoneIcon />}<span className="min-w-0 truncate">{text}</span>
      </button>
    </>
  );
}
