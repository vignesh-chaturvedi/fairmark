/** Numbers for the board's hero: how Solana prices the stock market right now. */
import { boardQuote } from "./board";
import { FAIR_BAND_BPS } from "./format";
import { HEAT_STEPS } from "./heat";
import type { AssetSnapshot } from "./snapshot";

export interface HeroData {
  counts: { cheap: number; fair: number; rich: number };
  /** Stocks per heat step, cheapest to richest (7 steps, matching the map legend). */
  buckets: number[];
  /** Stocks with a fair value right now. */
  priced: number;
  /** Perpetual-futures venue quotes behind those fair values. */
  perpQuotes: number;
  /** Solana tokens with an executable Jupiter quote in this snapshot. */
  tokensQuoted: number;
}

/** Which of the map's 7 colour steps a premium falls in: 0 = cheapest, 3 = fair, 6 = richest. */
export function heatStep(premium: number): number {
  const a = Math.abs(premium);
  if (a <= FAIR_BAND_BPS) return 3;
  const step = a < HEAT_STEPS[1] ? 0 : a < HEAT_STEPS[2] ? 1 : 2;
  return premium < 0 ? 2 - step : 4 + step;
}

/** Counts only stocks with an executable quote, the same ones the map colours. */
export function heroData(assets: AssetSnapshot[]): HeroData {
  const buckets = [0, 0, 0, 0, 0, 0, 0];
  for (const a of assets) {
    if (a.fair.value == null) continue;
    const q = boardQuote(a);
    if (!q || q.indicative || q.premiumBps == null) continue;
    buckets[heatStep(q.premiumBps)]++;
  }
  return {
    counts: { cheap: buckets[0] + buckets[1] + buckets[2], fair: buckets[3], rich: buckets[4] + buckets[5] + buckets[6] },
    buckets,
    priced: assets.filter((a) => a.fair.value != null).length,
    perpQuotes: assets.reduce((n, a) => n + (a.fair.value != null ? a.fair.venuesUsed : 0), 0),
    tokensQuoted: assets.reduce((n, a) => n + a.tokens.filter((t) => t.quote).length, 0),
  };
}

/** One word for the market's mood, from how many stocks sit in each band. */
export function moodOf(c: HeroData["counts"]): string {
  const total = c.cheap + c.fair + c.rich;
  if (!total) return "No quotes yet";
  if (c.fair / total >= 0.6) return "Mostly fair";
  if (c.cheap > c.rich * 2) return "Leaning cheap";
  if (c.rich > c.cheap * 2) return "Leaning rich";
  return "Mixed";
}

/** Countdown text from now to an ISO time (pages that use it render per request). */
export function countdownTo(iso: string): string {
  return fmtCountdown(Date.parse(iso) - Date.now());
}

/** "4h 41m 12s", or "41m 12s" under an hour. */
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${m}m ${String(sec).padStart(2, "0")}s` : `${m}m ${String(sec).padStart(2, "0")}s`;
}
