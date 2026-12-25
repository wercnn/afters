"use client";
// Photo uploader: hash in the browser, ask the server for a presigned URL, PUT the original straight to
// storage, then tell the server to record it (see docs/architecture.md, "Uploading photos").
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { validateFile } from "@/lib/upload-rules";

type Status = "hashing" | "waiting" | "uploading" | "done" | "skipped" | "rejected" | "failed";
type Item = { id: number; name: string; status: Status; pct: number; message?: string };
type Prepared =
  | { status: "upload"; key: string; url: string; contentType: string }
  | { status: "skipped" }
  | { status: "rejected"; reason: string };

const CONCURRENCY = 3;

async function sha256Hex(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function put(url: string, file: File, contentType: string, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.send(file);
  });
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Request failed (${res.status})`);
  return json as T;
}

export function Uploader({ eventId }: { eventId: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const files = useRef(new Map<number, { file: File; sha256: string }>());
  const nextId = useRef(0);
  const router = useRouter();
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);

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
      patch(id, { status: "uploading", pct: 0, message: undefined });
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
      patch(id, { status: "failed", message: e instanceof Error ? e.message : "Upload failed" });
    }
  }

  async function onPick(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    input.value = "";
    const added: Item[] = picked.map((f) => ({ id: nextId.current++, name: f.name, status: "hashing", pct: 0 }));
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
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) await run(id);
    }));
  }

  const label = (i: Item) => ({
    hashing: "Checking…", waiting: "Waiting…", uploading: `Uploading ${i.pct}%`, done: "Done",
    skipped: "Skipped (already in this event)", rejected: i.message ?? "Not supported",
    failed: i.message ?? "Failed",
  })[i.status];

  return (
    <section aria-labelledby="upload" className="flex flex-col gap-2">
      <h2 id="upload" className="font-medium">Add photos</h2>
      <input
        type="file" multiple accept="image/*,.heic,.heif" aria-label="Choose photos"
        className="min-h-11 w-full text-base"
        onChange={(e) => void onPick(e.currentTarget)}
      />
      {items.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-2" data-status={i.status}>
              <span className="truncate">{i.name}</span>
              <span className={i.status === "failed" || i.status === "rejected" ? "text-red-600" : "text-zinc-500"}>
                {label(i)}
              </span>
              {i.status === "failed" && (
                <button className="min-h-11 underline" onClick={() => void run(i.id)}>Retry</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
