import type { AssetSnapshot, TokenSnapshot } from "./snapshot";
import { SUSPECT_PREMIUM_BPS } from "./units";

export interface BoardQuote {
  token: TokenSnapshot;
  premiumBps: number | null;
  /** Last trade on the deepest USD/SOL pool, not an executable quote. */
  indicative: boolean;
  spreadBps: number | null;
}

/**
 * What the board shows for a stock: its cheapest token to buy (executable quote),
 * or, without quotes, the last trade on the deepest USD/SOL pool.
 */
export function boardQuote(a: AssetSnapshot): BoardQuote | null {
  const best = a.bestBuy ? a.tokens.find((t) => t.mint === a.bestBuy!.mint) : undefined;
  if (best) return { token: best, premiumBps: best.premiumBps?.mid ?? null, indicative: false, spreadBps: best.quote?.spreadBps ?? null };
  const fallback = a.tokens
    .flatMap((t) => t.pools.map((p) => ({ t, p })))
    .filter((x) => x.p.lastTradePremiumBps != null && x.p.counter !== "other" && Math.abs(x.p.lastTradePremiumBps) <= SUSPECT_PREMIUM_BPS)
    .sort((x, y) => y.p.reserveUsd - x.p.reserveUsd)[0];
  return fallback ? { token: fallback.t, premiumBps: fallback.p.lastTradePremiumBps, indicative: true, spreadBps: null } : null;
}
