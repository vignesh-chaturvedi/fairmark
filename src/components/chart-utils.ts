/** Shared helpers for the SVG time charts: a New York time axis and tidy tick steps. */

const etAxis = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  day: "numeric",
  hour: "numeric",
  hourCycle: "h23",
});

/** "Mon, Dec 7, 6:59 AM" in New York time, for tooltips and table views. */
export const etHover = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function etClock(t: number): { weekday: string; day: string; hour: number } {
  const p: Record<string, string> = {};
  for (const part of etAxis.formatToParts(t)) p[part.type] = part.value;
  return { weekday: p.weekday, day: p.day, hour: Number(p.hour) % 24 };
}

/** "Wed 2" at New York midnight, "6 AM" or "6 PM" otherwise. */
export function tickLabel(t: number): string {
  const { weekday, day, hour } = etClock(t);
  return hour === 0 ? `${weekday} ${day}` : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
}

/** A 1, 2 or 5 × 10^n step that splits `range` into about `target` parts. */
export function niceStep(range: number, target = 4): number {
  const raw = Math.max(range, Number.EPSILON) / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p;
}

/** X ticks at New York midnight, or every 6 hours on short ranges; none hugging the plot edges. */
export function timeTicks(from: number, to: number, x: (t: number) => number, left: number, innerW: number): number[] {
  const ticks: number[] = [];
  const every = to - from > 36 * 3600_000 ? 24 : 6;
  for (let t = Math.ceil(from / 3600_000) * 3600_000; t <= to; t += 3600_000) {
    const px = x(t);
    if (etClock(t).hour % every === 0 && px > left + 18 && px < left + innerW - 18) ticks.push(t);
  }
  return ticks;
}
