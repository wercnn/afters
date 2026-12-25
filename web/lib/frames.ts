type Stamped = { id: string; createdAt: string };

function byUploadOrder(a: Stamped, b: Stamped): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Frame numbers by upload order: oldest is 1. Adding a newer photo never changes existing numbers. */
export function frameNumbers(photos: Stamped[]): Map<string, number> {
  const map = new Map<string, number>();
  [...photos].sort(byUploadOrder).forEach((p, i) => map.set(p.id, i + 1));
  return map;
}

/** Display order: newest first (exact reverse of upload order). */
export function newestFirst<T extends Stamped>(photos: T[]): T[] {
  return [...photos].sort((a, b) => byUploadOrder(b, a));
}
