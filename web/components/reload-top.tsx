"use client";
// After a reload near the top of a page, start at the very top (owner, 27 Dec). The Google app on iOS 26 restores the
// scroll on reload a little way down (60 px, the top bar's height) and then won't let you drag back up, so the top bar
// is out of reach. A reload far down a long page keeps its place. What happened is written to <html data-reload-top>
// for the ?debug=viewport overlay.
import { useEffect } from "react";

export const RELOAD_TOP_PX = 120;

export function ReloadTop() {
  useEffect(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "reload") return;
    const fix = () => {
      const before = Math.round(window.scrollY);
      if (before <= 0 || before > RELOAD_TOP_PX) return;
      window.scrollTo(0, 0);
      document.documentElement.dataset.reloadTop = `${before}→${Math.round(window.scrollY)}`;
    };
    // The browser restores the scroll around load; check then and once more just after.
    fix();
    const t = setTimeout(fix, 300);
    window.addEventListener("load", fix, { once: true });
    return () => { clearTimeout(t); window.removeEventListener("load", fix); };
  }, []);
  return null;
}
