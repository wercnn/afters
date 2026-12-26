"use client";
// See page.tsx. Each run: make N JPEGs of about the chosen size (random noise, so they can't compress away), check
// navigator.canShare({ files }), call navigator.share({ files }) inside the tap, and log the outcome and time.
import { useState, useSyncExternalStore } from "react";

type Size = { label: string; px: number };
const SIZES: Size[] = [{ label: "small (~0.3 MB)", px: 600 }, { label: "phone photo (~2–3 MB)", px: 1800 }, { label: "large (~6 MB)", px: 3000 }, { label: "full size (~10 MB+)", px: 4200 }];
const COUNTS = [1, 5, 10, 20, 30, 50];

async function makeJpeg(px: number, n: number): Promise<File> {
  const c = document.createElement("canvas");
  c.width = px; c.height = Math.round(px * 0.75);
  const g = c.getContext("2d")!;
  const img = g.createImageData(c.width, c.height);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = (Math.random() * 255) | 0; img.data[i + 1] = (Math.random() * 255) | 0; img.data[i + 2] = (n * 40) % 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = "#fff"; g.font = `${Math.round(px / 8)}px sans-serif`; g.fillText(`test ${n + 1}`, px / 10, px / 4);
  const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
  if (!blob) throw new Error(`the phone couldn't encode a ${c.width}×${c.height} JPEG`);
  return new File([blob], `save-test-${n + 1}.jpg`, { type: "image/jpeg" });
}

export function SaveTest() {
  const ua = useSyncExternalStore(() => () => {}, () => navigator.userAgent, () => "");
  const [size, setSize] = useState(1);
  const [count, setCount] = useState(5);
  const [files, setFiles] = useState<File[]>([]);
  const [making, setMaking] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const add = (line: string) => setLog((l) => [`${new Date().toLocaleTimeString()} ${line}`, ...l]);

  async function prepare() {
    if (making) return;
    setMaking(true);
    setFiles([]);
    const t = performance.now();
    const out: File[] = [];
    try {
      for (let i = 0; i < count; i++) out.push(await makeJpeg(SIZES[size].px, i));
      const mb = out.reduce((sum, f) => sum + f.size, 0) / 1e6;
      setFiles(out);
      add(`made ${count} × ${SIZES[size].label}: ${mb.toFixed(1)} MB in ${Math.round(performance.now() - t)} ms`);
    } catch (e) {
      // Running out of memory or failing to encode is itself a result for this test.
      add(`making failed after ${out.length} of ${count}: ${(e as Error).message}`);
    } finally {
      setMaking(false);
    }
  }


  // share() must be called directly in the tap, so files are prepared first (step 1) and shared in step 2.
  async function share() {
    if (!files.length) return add("prepare first");
    const can = typeof navigator.canShare === "function" ? navigator.canShare({ files }) : "no canShare";
    add(`canShare(${files.length} files): ${String(can)}`);
    if (typeof navigator.share !== "function") return add("navigator.share is not available");
    const t = performance.now();
    try {
      await navigator.share({ files });
      add(`share: done in ${Math.round(performance.now() - t)} ms (did "Save N images" appear and work?)`);
    } catch (e) {
      const err = e as DOMException;
      add(`share: ${err.name}: ${err.message}`);
    }
  }

  function download() {
    if (!files.length) return add("prepare first");
    for (const f of files) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }
    add(`download: started ${files.length} downloads`);
  }

  const heicCheck = () => {
    const f = new File([new Uint8Array(8)], "test.heic", { type: "image/heic" });
    const can = typeof navigator.canShare === "function" ? navigator.canShare({ files: [f] }) : "no canShare";
    add(`canShare(HEIC type): ${String(can)}`);
  };

  const btn = "min-h-11 border-2 border-ink px-3 font-semibold";
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-[14px]">
      <h1 className="text-[40px] font-bold leading-none">Save to phone: test</h1>
      <p className="text-ink-2">Test photos made on this phone. Nothing is uploaded. Try a few sizes and counts, then send a screenshot of the log.</p>
      <p className="break-words font-mono text-[13px] text-ink-2">{ua}</p>
      <fieldset className="flex flex-wrap gap-2"><legend className="font-semibold">Size</legend>
        {SIZES.map((s, i) => <button key={s.label} type="button" aria-pressed={size === i} onClick={() => setSize(i)} className={`${btn} ${size === i ? "bg-ink text-white" : ""}`}>{s.label}</button>)}
      </fieldset>
      <fieldset className="flex flex-wrap gap-2"><legend className="font-semibold">How many</legend>
        {COUNTS.map((n) => <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)} className={`${btn} ${count === n ? "bg-ink text-white" : ""}`}>{n}</button>)}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={prepare} disabled={making} className={`${btn} disabled:opacity-50`}>{making ? "Making…" : `1. Make ${count} test photos`}</button>
        <button type="button" onClick={share} className={`${btn} bg-red text-white`}>2. Share / Save</button>
        <button type="button" onClick={download} className={btn}>Download instead</button>
        <button type="button" onClick={heicCheck} className={btn}>Check HEIC</button>
      </div>
      <ol aria-live="polite" className="flex flex-col gap-1 font-mono text-[13px]">{log.map((l, i) => <li key={i}>{l}</li>)}</ol>
    </main>
  );
}
