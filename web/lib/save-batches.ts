// Save to phone (1.6lb): the photos go to the phone's share sheet in batches, so a phone never holds hundreds of MB at
// once. A batch is as many photos as fit in SAVE_BATCH_BYTES (at most SAVE_BATCH_MAX); a photo of unknown size counts
// as UNKNOWN_BYTES. One photo bigger than the cap still gets a batch of its own. The owner's iPhone test (1.6la) saved
// 30 test photos in one share sheet; full-size digicam JPEGs are bigger, hence the size cap.
export const SAVE_BATCH_BYTES = 150 * 1024 * 1024;
export const SAVE_BATCH_MAX = 30;
const UNKNOWN_BYTES = 8 * 1024 * 1024;

export function saveBatches<T extends { bytes: number | null }>(items: T[], maxBytes = SAVE_BATCH_BYTES, maxCount = SAVE_BATCH_MAX): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const it of items) {
    const b = it.bytes ?? UNKNOWN_BYTES;
    if (cur.length > 0 && (size + b > maxBytes || cur.length >= maxCount)) { out.push(cur); cur = []; size = 0; }
    cur.push(it);
    size += b;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/** "photos 21–40" style range for batch i (1-based numbers, in the order shown). */
export function batchRange(batches: unknown[][], i: number): [number, number] {
  const start = batches.slice(0, i).reduce((n, b) => n + b.length, 0);
  return [start + 1, start + batches[i].length];
}
