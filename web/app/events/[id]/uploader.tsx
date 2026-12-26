"use client";
// Photo uploader: hash in the browser, ask the server for a presigned URL, PUT the original straight to
// storage, then tell the server to record it (see docs/architecture.md, "Uploading photos").
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { setUploadsInProgress } from "@/lib/upload-activity";
import { API_TIMEOUT_MS, classifyUploadError, PUT_IDLE_MS, UploadError } from "@/lib/upload-client";
import { useFullScreen } from "@/components/use-full-screen";
import { validateFile, STORAGE_BUSY } from "@/lib/upload-rules";

type Status = "hashing" | "waiting" | "uploading" | "done" | "skipped" | "rejected" | "failed";
type Item = { id: number; retryable?: boolean; name: string; status: Status; pct: number; message?: string; signedOut?: boolean; preview?: string; broken?: boolean };
type Prepared =
  | { status: "upload"; key: string; url: string; contentType: string }
  | { status: "skipped" }
  | { status: "rejected"; reason: string };

const CONCURRENCY = 3;
const PANEL_MARGIN = 28, PANEL_WIDTH = 400, MIN_PANEL = 300; // px, the desktop panel's lg:right-7 / lg:bottom-7 / lg:w-[400px]
const HEIC = /\.hei[cf]$/i;

const lower = (m: string) => m.replace(/\.$/, "").replace(/^([A-Z])([a-z])/, (_, a: string, b: string) => a.toLowerCase() + b);
// Wording for a file that was never uploaded: the rule message from validateFile, in the design's short form.
function notAdded(reason?: string) {
  if (!reason || /video|only photos/i.test(reason)) return "Not added, photos only";
  const big = /max (\d+) MB/.exec(reason);
  return big ? `Not added, over ${big[1]} MB` : `Not added, ${lower(reason)}`;
}
const rowLabel = (i: Item) => ({
  hashing: "Waiting", waiting: "Waiting", uploading: `Uploading, ${i.pct}%`, done: "Done",
  skipped: "Skipped, already uploaded", rejected: notAdded(i.message), failed: `Failed, ${lower(i.message ?? "upload failed")}`,
})[i.status];

async function sha256Hex(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function put(url: string, file: File, contentType: string, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    // Abort only when the upload stalls: the timer restarts on every progress event.
    let stalled = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => { stalled = true; xhr.abort(); }, PUT_IDLE_MS); };
    const done = () => clearTimeout(idle);
    // Once the whole file is sent, wait for storage's reply on its own timer: a reply that never comes is a
    // timeout too (never "Uploading, 100%" forever).
    xhr.upload.onload = () => { clearTimeout(idle); idle = setTimeout(() => { stalled = true; xhr.abort(); }, API_TIMEOUT_MS); };
    xhr.upload.onprogress = (e) => { arm(); if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => { done(); if (xhr.status >= 200 && xhr.status < 300) resolve(); else reject(new Error(`Upload failed (${xhr.status})`)); };
    xhr.onerror = () => { done(); reject(new Error("Network error")); };
    // The network itself can time out (no xhr.timeout is set): treat it like a stall.
    xhr.ontimeout = () => { done(); reject(new Error("The upload timed out")); };
    xhr.onabort = () => { done(); reject(new Error(stalled ? "The upload timed out" : "The upload was cancelled")); };
    xhr.send(file);
    arm();
  });
}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(e instanceof DOMException && e.name === "TimeoutError" ? "The upload timed out" : "Network error");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const kind = classifyUploadError(res.status);
    throw new UploadError(kind === "signed-out" ? "Signed out" : (json as { error?: string }).error ?? `Request failed (${res.status})`, kind);
  }
  return json as T;
}

export function Uploader({ eventId, title }: { eventId: string; title: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const [hidden, setHidden] = useState(false);
  const files = useRef(new Map<number, { file: File; sha256: string }>());
  const nextId = useRef(0);
  const urls = useRef(new Set<string>());
  const router = useRouter();
  const itemsRef = useRef<Item[]>([]);
  useEffect(() => { itemsRef.current = items; });
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const live = urls.current;
    return () => { clearTimeout(refreshTimer.current); live.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);

  // Phone: the panel is a full-screen dialog. Desktop: a non-modal corner panel.
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const sync = () => setPhone(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const panel = useRef<HTMLElement>(null);

  // Re-fetch the page after a file finishes so its grid tile shows up. Debounced so a burst is one refresh.
  const refreshSoon = () => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => router.refresh(), 500);
  };

  const patch = (id: number, p: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...p } : i)));

  async function run(id: number) {
    const { file, sha256 } = files.current.get(id)!;
    try {
      patch(id, { status: "uploading", pct: 0, message: undefined, signedOut: false });
      const { results } = await post<{ results: Prepared[] }>("/api/uploads/prepare", {
        eventId, files: [{ name: file.name, type: file.type, bytes: file.size, sha256 }],
      });
      const r = results?.[0];
      if (!r) throw new Error("Upload failed. Please retry.");
      if (r.status === "rejected") return patch(id, { status: "rejected", message: r.reason });
      if (r.status === "skipped") { patch(id, { status: "skipped" }); return refreshSoon(); }
      await put(r.url, file, r.contentType, (pct) => patch(id, { pct }));
      const done = await post<{ status: string }>("/api/uploads/complete", {
        eventId, key: r.key, sha256, name: file.name, type: r.contentType, bytes: file.size,
      });
      patch(id, { status: done.status === "skipped" ? "skipped" : "done", pct: 100 });
      refreshSoon();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Upload failed";
      patch(id, {
        status: "failed", message,
        signedOut: e instanceof UploadError && e.kind === "signed-out",
        // Worth trying again by itself once the connection is back (not signed out, not a server refusal).
        retryable: message === "Network error" || message === "The upload timed out" || message === STORAGE_BUSY,
      });
    }
  }

  // Runs the given rows, CONCURRENCY at a time. They show as waiting first, so a second tap can't start them twice.
  // Rows already queued by an earlier tap or `online` event (state may not have re-rendered yet) are skipped,
  // so nothing starts twice.
  const queuedRef = useRef(new Set<number>());
  async function drain(ids: number[]) {
    const queue = ids.filter((id) => !queuedRef.current.has(id));
    queue.forEach((id) => { queuedRef.current.add(id); patch(id, { status: "waiting", message: undefined }); });
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        try { await run(id); } finally { queuedRef.current.delete(id); }
      }
    }));
  }
  // Only rows a retry can help: network errors, timeouts and busy servers (not 4xx refusals or signed-out ones).
  const retryAll = () => void drain(itemsRef.current.filter((i) => i.status === "failed" && i.retryable && !i.signedOut).map((i) => i.id));

  // The connection came back: retry rows that failed on the network or a timeout, with no taps.
  useEffect(() => {
    const online = () => void drain(itemsRef.current.filter((i) => i.status === "failed" && i.retryable && !i.signedOut).map((i) => i.id));
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  });

  async function onPick(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    input.value = "";
    // Previews are object URLs of the file. HEIC and videos can't be shown, so they get the grey square.
    const added: Item[] = picked.map((f) => {
      const canShow = f.type.startsWith("image/") && !/hei[cf]/i.test(f.type) && !HEIC.test(f.name);
      const preview = canShow ? URL.createObjectURL(f) : undefined;
      if (preview) urls.current.add(preview);
      return { id: nextId.current++, name: f.name, status: "hashing", pct: 0, preview };
    });
    setHidden(false);
    setItems((all) => [...all, ...added]);
    const seen = new Set<string>();
    const queue: number[] = [];
    for (const [n, file] of picked.entries()) {
      const id = added[n].id;
      // Same rules as the server (type, size), run before reading the file. The checksum is a placeholder.
      const pre = validateFile({ name: file.name, type: file.type, bytes: file.size, sha256: "0".repeat(64) });
      if (!pre.ok) {
        patch(id, { status: "rejected", message: pre.reason });
      } else {
        try {
          const sha256 = await sha256Hex(file);
          files.current.set(id, { file, sha256 });
          if (seen.has(sha256)) patch(id, { status: "skipped" });
          else { seen.add(sha256); patch(id, { status: "waiting" }); queue.push(id); }
        } catch {
          patch(id, { status: "rejected", message: "Couldn't read this file." });
        }
      }
    }
    await drain(queue);
  }

  // Closing only hides the list; uploads carry on. It also frees the previews.
  const close = () => {
    setHidden(true);
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current.clear();
    setItems((all) => all.map((i) => ({ ...i, preview: undefined })));
  };

  const count = (...s: Status[]) => items.filter((i) => s.includes(i.status)).length;
  const sorted = count("done", "skipped"), going = count("hashing", "waiting", "uploading");
  const failed = count("failed"), notAddedN = count("rejected");
  // Only finished rows count as full; failed rows are 0, and files that were never added are left out.
  const counted = items.filter((i) => i.status !== "rejected");
  const overall = counted.length
    ? Math.round(counted.reduce((n, i) => n + (i.status === "uploading" ? i.pct : i.status === "done" || i.status === "skipped" ? 100 : 0), 0) / counted.length)
    : 0;
  const retryable = items.filter((i) => i.status === "failed" && i.retryable && !i.signedOut).length;
  const summary = [
    sorted && `${sorted} sorted`, going && `${going} going up`,
    failed && (failed === 1 ? "1 needs a retry" : `${failed} need a retry`), notAddedN && `${notAddedN} not added`,
  ].filter(Boolean).join(", ");
  const n = items.length;
  const open = n > 0 && !hidden;

  // Desktop: the corner panel is anchored bottom right and grows up to 80vh, which can reach the Upload photos and
  // Download all buttons beside the title. While they are in view and in the panel's column, cap the panel's height so
  // it stops just below them (bug-bash bug 10). Never below MIN_PANEL, so the list stays usable. Phone: full screen.
  const [maxH, setMaxH] = useState<number | null>(null);
  useEffect(() => {
    const actions = document.querySelector<HTMLElement>('[data-testid="event-actions"]');
    if (!open || phone || !actions) return;   // (maxH is only used while open on desktop)
    const measure = () => {
      const r = actions.getBoundingClientRect();
      const panelLeft = window.innerWidth - PANEL_MARGIN - PANEL_WIDTH;
      const below = r.bottom + 12;
      setMaxH(r.right > panelLeft - 12 && below > 0 ? Math.min(0.8 * window.innerHeight, Math.max(MIN_PANEL, window.innerHeight - PANEL_MARGIN - below)) : null);
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(actions);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure); watch.disconnect(); };
  }, [open, phone]);

  // Phone: the Upload photos bar is fixed to the bottom and 1 to 3 rows tall, so the pill sits just above it
  // (its height plus the safe area, which the bar's own padding includes). Desktop: the bar is inline; no lift.
  const [barH, setBarH] = useState(0);
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('[data-testid="event-actions"]');
    if (!phone || !bar) return;
    const measure = () => setBarH(Math.ceil(bar.getBoundingClientRect().height));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(bar);
    return () => watch.disconnect();
  }, [phone, hidden, n > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tell Sign out how many files are still going, so it can warn first (lib/upload-activity.ts).
  useEffect(() => {
    setUploadsInProgress(going);
    return () => setUploadsInProgress(0);
  }, [going]);

  // Warn before a reload or leaving while files are still hashing, waiting or uploading.
  useEffect(() => {
    if (!going) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [going > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // On phone the panel is a modal dialog: Back, Escape, focus and the Tab trap come from the shared helper.
  // Closing only hides the list, so uploads carry on. Desktop's corner panel stays non-modal (not active).
  const fullScreen = useFullScreen({ active: open && phone, onClose: close, container: panel,
    fallback: () => document.querySelector<HTMLElement>('[data-testid="event-actions"] button') });

  return (
    // `contents`: the wrapper has no box of its own, so it doesn't take a flex gap on the page when nothing is open.
    <div className="contents">
      {/* Hidden; the "Upload photos" buttons in the header open it. */}
      <input
        id="photo-input" type="file" multiple accept="image/*,.heic,.heif" aria-label="Choose photos"
        className="sr-only" tabIndex={-1}
        onChange={(e) => void onPick(e.currentTarget)}
      />
      {n > 0 && hidden && (failed > 0 || going > 0) && (
        // After Close, a later failure or an upload still going must not stay invisible: this pill reopens the list.
        <button type="button" className="btn btn-secondary fixed right-[calc(1rem+env(safe-area-inset-right,0px))] bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-30 bg-table lg:right-7 lg:bottom-7"
          style={phone && barH ? { bottom: barH + 12 } : undefined} onClick={() => setHidden(false)}>
          {failed === 0 ? `Uploading ${going}…` : failed === 1 ? "1 needs a retry" : `${failed} need a retry`}
        </button>
      )}
      {open && (
        <section ref={panel} aria-label="Uploads" style={!phone && maxH ? { maxHeight: maxH } : undefined}
          role={phone ? "dialog" : undefined} aria-modal={phone ? true : undefined}
          className="pt-safe px-safe fixed inset-0 z-30 flex flex-col bg-table lg:inset-auto lg:pt-0 lg:px-0 lg:right-7 lg:bottom-7 lg:max-h-[80vh] lg:w-[400px] lg:border lg:border-rule lg:shadow-lg">
          <div className="flex flex-col gap-2 p-[14px] lg:p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="text-ink-2">{title}</p>
              <button data-autofocus type="button" aria-label="Close" onClick={fullScreen.close} className="-mt-2 -mr-3 flex size-11 items-center justify-center">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
              </button>
            </div>
            <h2 className="text-[46px] leading-none font-bold lg:text-[32px]">
              {going ? `Uploading ${n} ${n === 1 ? "photo" : "photos"}` : failed ? `${failed} didn’t upload` : "Upload finished"}
            </h2>
            <div role="progressbar" aria-label="Overall upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overall} className="h-2 bg-rule">
              <div className="h-full bg-red" style={{ width: `${overall}%` }} />
            </div>
            <p aria-live="polite">{summary}{summary && "."}{going > 0 && " Keep this page open."}</p>
            {retryable >= 2 && <button type="button" className="btn btn-secondary self-start" onClick={retryAll}>Retry all</button>}
          </div>
          <ul className="flex-1 overflow-y-auto border-t border-rule px-[14px] lg:px-4">
            {items.map((i) => (
              <li key={i.id} data-status={i.status} className="flex items-center gap-3 border-b border-rule py-3 last:border-0">
                {i.preview && !i.broken ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a local object URL, nothing to optimise
                  <img src={i.preview} alt="" onError={() => patch(i.id, { broken: true })} className="size-12 shrink-0 object-cover" />
                ) : (
                  <span aria-hidden="true" className="size-12 shrink-0 bg-rule" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{i.name}</p>
                  <p className={`text-base ${i.status === "failed" ? "text-red-text" : "text-ink-2"}`}>{rowLabel(i)}</p>
                  {i.status === "uploading" && (
                    <div className="mt-1 h-1 bg-rule"><div className="h-full bg-red" style={{ width: `${i.pct}%` }} /></div>
                  )}
                </div>
                {i.status === "failed" && i.signedOut && (
                  <Link className="btn btn-secondary" href={`/signin?next=/events/${eventId}`}>Sign in again</Link>
                )}
                {i.status === "failed" && !i.signedOut && (
                  <button type="button" className="btn btn-secondary" onClick={() => void run(i.id)}>Retry</button>
                )}
              </li>
            ))}
          </ul>
          <div className="border-t border-rule p-[14px] pb-[calc(14px+env(safe-area-inset-bottom))] lg:hidden">
            <button type="button" className="btn btn-primary w-full" onClick={() => document.getElementById("photo-input")?.click()}>
              Add more photos
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
