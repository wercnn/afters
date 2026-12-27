// How this device keeps photos (1.8w, owner decision A, 27 Dec; ADR-0023). Decided by the device, never the window
// width; layout still follows width.
// - "share": iPhone and iPad. The share sheet puts photos into Photos. iPadOS Safari reports itself as a Mac, so a
//   "Macintosh" with a touch screen is an iPad (no Mac has one).
// - "download": Android. Its share sheet often has no plain "save", but downloads land in the gallery. Not tested on a
//   real Android phone yet.
// - "computer": everything else, at any window width: the computer's download.
export type SaveMethod = "share" | "download" | "computer";

export function saveMethodFor(d: { userAgent: string; maxTouchPoints: number }): SaveMethod {
  const ua = d.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return "share";
  if (/Macintosh/.test(ua) && d.maxTouchPoints > 1) return "share";
  if (/Android/.test(ua)) return "download";
  return "computer";
}
