// Median of repeated timings, ignoring the first (cold) one. Used by the smoke speed check (CLAUDE.md edge case 7).
// Imported with its .ts extension because scripts/smoke.ts runs under plain node.
export function medianIgnoringFirst(samples: number[]): number {
  const rest = samples.slice(1).sort((a, b) => a - b);
  if (rest.length === 0) throw new Error("need at least two samples");
  const mid = rest.length >> 1;
  return rest.length % 2 ? rest[mid] : (rest[mid - 1] + rest[mid]) / 2;
}
