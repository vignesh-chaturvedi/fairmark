export function median(values: readonly number[]): number | null {
  const xs = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/**
 * Weighted quantile (q in [0,1]) using the "lower" convention on the
 * cumulative weight. With q = 0.5 this is the weighted median.
 */
export function weightedQuantile(points: ReadonlyArray<{ value: number; weight: number }>, q: number): number | null {
  const xs = points
    .filter((p) => Number.isFinite(p.value) && Number.isFinite(p.weight) && p.weight > 0)
    .slice()
    .sort((a, b) => a.value - b.value);
  if (xs.length === 0) return null;
  const total = xs.reduce((s, p) => s + p.weight, 0);
  const target = q * total;
  let acc = 0;
  for (const p of xs) {
    acc += p.weight;
    if (acc >= target) return p.value;
  }
  return xs[xs.length - 1].value;
}

export const weightedMedian = (points: ReadonlyArray<{ value: number; weight: number }>) =>
  weightedQuantile(points, 0.5);

export function bps(ratio: number): number {
  return ratio * 10_000;
}
