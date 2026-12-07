/**
 * Display formatting (en-US). Internal math always keeps full precision.
 * Rules: null/NaN/Infinity -> "--", no scientific notation, no signed zero,
 * K/M/B/T only for USD values, never for prices or basis points.
 */

const DASH = "--";
const ok = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

const nf = (min: number, max: number) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });

/** USD value (liquidity, volume, open interest). Compact abbreviates >= 1K. */
export function usdValue(x: number | null | undefined, compact = true): string {
  if (!ok(x)) return DASH;
  if (x === 0) return "$0.00";
  const sign = x < 0 ? "-" : "";
  const a = Math.abs(x);
  if (a < 0.005) return `${sign}<$0.01`;
  if (compact && a >= 1_000) {
    const units: Array<[number, string]> = [
      [1e12, "T"],
      [1e9, "B"],
      [1e6, "M"],
      [1e3, "K"],
    ];
    for (const [v, u] of units) {
      if (a >= v) {
        const s = nf(0, 1).format(Math.round((a / v) * 10) / 10);
        return `${sign}$${s}${u}`;
      }
    }
  }
  return `${sign}$${nf(2, 2).format(a)}`;
}

/** Price of one share or token. Never abbreviated. */
export function price(x: number | null | undefined): string {
  if (!ok(x)) return DASH;
  if (x === 0) return "$0.00";
  const a = Math.abs(x);
  const sign = x < 0 ? "-" : "";
  if (a >= 100) return `${sign}$${nf(2, 2).format(a)}`;
  if (a >= 1) return `${sign}$${nf(3, 3).format(a)}`;
  return `${sign}$${nf(4, 6).format(a)}`;
}

/** Signed basis points (a delta): "+2.6 bps", "-41.0 bps", "0.0 bps". */
export function bps(x: number | null | undefined, decimals = 1): string {
  if (!ok(x)) return DASH;
  const factor = 10 ** decimals;
  const rounded = Math.round(Math.abs(x) * factor) / factor;
  if (rounded === 0) return x === 0 ? `${(0).toFixed(decimals)} bps` : `${x < 0 ? "-" : "+"}<${(1 / factor).toFixed(decimals)} bps`;
  const s = nf(decimals, decimals).format(rounded);
  return `${x < 0 ? "-" : "+"}${s} bps`;
}

/** Signed percent from a fraction (0.0123 -> "+1.23%"). */
export function pctDelta(fraction: number | null | undefined, decimals = 2): string {
  if (!ok(fraction)) return DASH;
  const p = fraction * 100;
  const factor = 10 ** decimals;
  const rounded = Math.round(Math.abs(p) * factor) / factor;
  if (rounded === 0) return p === 0 ? `${(0).toFixed(decimals)}%` : `${p < 0 ? "-" : "+"}<${(1 / factor).toFixed(decimals)}%`;
  return `${p < 0 ? "-" : "+"}${nf(decimals, decimals).format(rounded)}%`;
}

/**
 * Token quantity with decimals chosen from the token's price, so rounding hides
 * less than $0.0001 of value (e.g. a $420 share shows 7 decimals).
 */
export function tokenAmount(x: number | null | undefined, priceUsd: number | null | undefined): string {
  if (!ok(x)) return DASH;
  if (x === 0) return "0";
  const decimals = ok(priceUsd) && priceUsd > 0 ? Math.min(12, Math.max(0, Math.ceil(-Math.log10(0.0001 / priceUsd)))) : 4;
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(x);
}

/** Onchain share multiplier, shown exactly enough to see a dividend (e.g. "1.007474"). */
export function multiplier(x: number | null | undefined): string {
  if (!ok(x)) return DASH;
  return `×${x.toFixed(6)}`;
}

/** Funding rate as CoinGecko reports it (already in %). */
export function funding(x: number | null | undefined): string {
  if (!ok(x)) return DASH;
  if (x === 0) return "0.0000%";
  return `${x < 0 ? "-" : "+"}${Math.abs(x).toFixed(4)}%`;
}

/** A length of time: "<1m", "35m", "2h 31m", "1d 4h". */
export function duration(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  return m < 1 ? "<1m" : m < 60 ? `${m}m` : m < 60 * 24 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

/** "in 2d 4h", "in 35m", "3m ago". */
export function relativeTime(target: Date | string, now: Date = new Date()): string {
  const t = typeof target === "string" ? new Date(target) : target;
  const diff = t.getTime() - now.getTime();
  return diff >= 0 ? `in ${duration(diff)}` : `${duration(diff)} ago`;
}

export function shortAddress(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** Premiums within this many bps of fair value read as "Fair". */
export const FAIR_BAND_BPS = 15;

/** Plain-language read of a premium for a buyer. */
export function premiumVerdict(midBps: number | null | undefined): { label: string; tone: "fair" | "rich" | "cheap" | "none" } {
  if (!ok(midBps)) return { label: "No quote", tone: "none" };
  if (Math.abs(midBps) <= FAIR_BAND_BPS) return { label: "Fair", tone: "fair" };
  return midBps > 0 ? { label: "Rich", tone: "rich" } : { label: "Cheap", tone: "cheap" };
}
