"use client";
// Diagnostic for phone browsers (task 1.8m): add ?debug=viewport to any page to see what the browser reports while
// you scroll and reload: safe-area insets, scroll position, viewport sizes and where the top bar is. Shows nothing
// otherwise. Temporary: remove once the in-app browser reload issue is understood.
import { useEffect, useState, useSyncExternalStore } from "react";

function measure(probe: HTMLElement | null) {
  const cs = probe ? getComputedStyle(probe) : null;
  const bar = document.querySelector('[data-testid="topbar"]')?.getBoundingClientRect();
  const vv = window.visualViewport;
  return [
    `inset top/bottom: ${cs?.paddingTop} / ${cs?.paddingBottom}`,
    `inset left/right: ${cs?.paddingLeft} / ${cs?.paddingRight}`,
    `scrollY: ${Math.round(window.scrollY)}  (page ${document.documentElement.scrollHeight})`,
    `inner: ${window.innerWidth}×${window.innerHeight}`,
    `visual: ${vv ? `${Math.round(vv.width)}×${Math.round(vv.height)} at top ${Math.round(vv.offsetTop)}` : "n/a"}`,
    `top bar top: ${bar ? Math.round(bar.top) : "none"}`,
    `restoration: ${history.scrollRestoration}`,
    `reload to top: ${document.documentElement.dataset.reloadTop ?? "not needed"}`,
  ];
}

export function ViewportDebug() {
  // false on the server and during hydration, then the real value: no hydration mismatch.
  const on = useSyncExternalStore(() => () => {}, () => new URLSearchParams(window.location.search).get("debug") === "viewport", () => false);
  const [lines, setLines] = useState<string[]>([]);
  const [probe, setProbe] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!on) return;
    const update = () => setLines(measure(probe));
    const t = setInterval(update, 250);
    window.addEventListener("scroll", update, { passive: true });
    window.visualViewport?.addEventListener("resize", update);
    return () => { clearInterval(t); window.removeEventListener("scroll", update); window.visualViewport?.removeEventListener("resize", update); };
  }, [on, probe]);
  if (!on) return null;
  return (
    <>
      <div ref={setProbe} aria-hidden="true" className="pointer-events-none fixed size-0"
        style={{ padding: "env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)" }} />
      <pre aria-hidden="true" className="pointer-events-none fixed top-1/3 left-2 right-2 z-[100] whitespace-pre-wrap bg-black/80 p-2 font-mono text-[12px] leading-snug text-lime-300">
        {lines.join("\n")}
      </pre>
    </>
  );
}
