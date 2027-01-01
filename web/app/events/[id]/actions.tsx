"use client";
// "Upload photos" and ONE download button (1.8o, design pick 4A; ADR-0024). One element, so each control exists once in
// the DOM: on a phone it is the bar pinned to the bottom (Save to phone, no zips), on a computer it sticks to the top of
// the page while scrolling, so the download button is in view after ticking photos far down. The button itself, and
// what it covers (everyone, one person, or the ticked photos), is in download-button.tsx.
import { useEffect, useRef } from "react";
import { Button } from "@/components/button";
import { EVENT_ACTIONS_BAR, EVENT_ACTIONS_BAR_PRE, EVENT_ACTIONS_STICKY, EVENT_ACTIONS_WRAP, EVENT_ACTIONS_WRAP_PRE } from "@/lib/layout";
import { useFilter } from "./use-filter";
import { SaveToPhone, type SavePhoto } from "./save-to-phone";
import { ByDevice, useSaveMethod } from "./by-device";
import { DownloadButton } from "./download-button";
import { useTicks } from "./ticks";

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": true } as const;
const PlusIcon = () => <svg {...icon} width={24} height={24} strokeWidth={2.4}><path d="M12 5v14M5 12h14" /></svg>;
const UploadIcon = () => <svg {...icon}><path d="M12 16V4M7 9l5-5 5 5M4 20h16" /></svg>;

const plural = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

// Phone: one line per button, so labels never wrap. Upload always has the whole first row and the Save button the next.
const grow = "flex-1 whitespace-nowrap max-lg:px-3 lg:flex-none";
// On a phone (1.6lb, owner pick 1): one row, a square "+" for Upload beside the wide Save to phone button.
const uploadSquare = "max-lg:size-12 max-lg:flex-none max-lg:!px-0";

// One person's album for the download button: their name (null for the viewer's own) and their ready photo ids.
export type Album = { name: string | null; ids: string[] };

export function EventActions({ readyIds, eventId, albums, userId, uploaderIds, phonePhotos }: {
  readyIds: string[]; eventId: string; albums: Record<string, Album>; userId: string; uploaderIds: string[]; phonePhotos: SavePhoto[];
}) {
  // The person shown comes from the address, so a "Photos by" tap updates this button at once (1.8qa).
  const filterId = useFilter(userId, uploaderIds);
  const filter = filterId === null ? null : albums[filterId] ?? { name: "Someone", ids: [] };
  const whose = filter ? (filter.name === null ? "your " : `${filter.name}’s `) : "";
  // Phone: Save to phone for what is shown (no zip on a phone, owner 27 Dec).
  const shownIds = filter ? new Set(filter.ids) : null;
  const toSave = shownIds ? phonePhotos.filter((p) => shownIds.has(p.id)) : phonePhotos;
  const downloadLabel = `Download ${whose}${plural(toSave.length)}`;
  const saveLabel = `Save ${whose}${plural(toSave.length)}${filter ? "" : " to your phone"}`;
  // Computer: the ticked photos win over the person, who wins over everyone. Another set remounts the button (key).
  const { selecting, ids: ticked } = useTicks();
  const shown = selecting && ticked.length === 0 ? { ids: [], all: false, whose: "", key: "none" }
    : ticked.length > 0 ? { ids: ticked, all: false, whose: "", key: `t:${ticked.join()}` }
    : filter ? { ids: filter.ids, all: false, whose, key: `p:${filterId}:${filter.ids.length}` }
    : { ids: readyIds, all: true, whose: "", key: `all:${readyIds.length}` };
  // On a phone the bar is fixed at the bottom and its height depends on its state. The page leaves exactly that much
  // room below its last item (EVENT_MAIN reads --event-bar-h). A computer's bar sticks to the top: no room needed.
  const method = useSaveMethod();
  const computer = method === "computer";
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    // The header leaves room for the computer's bar beside "Photos by": its measured width.
    root.style.setProperty("--event-actions-w", "0px");
    root.style.setProperty("--event-bar-h", computer ? "0px" : "140px");
    if (!el || typeof ResizeObserver === "undefined") return () => { root.style.removeProperty("--event-bar-h"); root.style.removeProperty("--event-actions-w"); };
    const set = () => {
      const r = el.getBoundingClientRect();
      if (computer) root.style.setProperty("--event-actions-w", `${Math.ceil(r.width) + 24}px`);
      else root.style.setProperty("--event-bar-h", `${Math.ceil(r.height)}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); root.style.removeProperty("--event-bar-h"); root.style.removeProperty("--event-actions-w"); };
  }, [computer]);
  return (
    <div className={computer ? EVENT_ACTIONS_WRAP : method === null ? EVENT_ACTIONS_WRAP_PRE : "contents"}>
    <div data-testid="event-actions" ref={barRef} className={computer ? EVENT_ACTIONS_STICKY : method === null ? EVENT_ACTIONS_BAR_PRE : EVENT_ACTIONS_BAR}>
      <Button kind="main" className={`${grow} ${uploadSquare}`}
        aria-label="Upload photos" onClick={() => document.getElementById("photo-input")?.click()}>
        <span className="lg:hidden"><PlusIcon /></span><span className="contents max-lg:hidden"><UploadIcon />Upload photos</span>
      </Button>
      {/* Phone or computer is the device's call, not the width's (1.8w): a computer gets the zip at any width. */}
      <ByDevice phone={<SaveToPhone key={filterId ?? "all"} eventId={eventId} photos={toSave} label={saveLabel} downloadLabel={downloadLabel} />}
        computer={shown.key === "none"
          ? <Button kind="secondary" disabled className="whitespace-nowrap">Tick photos to download them</Button>
          : <DownloadButton key={shown.key} eventId={eventId} ids={shown.ids} all={shown.all} whose={shown.whose} />} />
    </div>
    </div>
  );
}
