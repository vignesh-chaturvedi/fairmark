/**
 * The "buy at fair" guard.
 *
 * A Jupiter swap carries a minimum output amount that the swap program
 * enforces onchain; it comes from the quote's slippage tolerance. We choose
 * that tolerance so the worst possible fill is exactly fair value plus the
 * buyer's limit. If the market moves past it before the transaction lands,
 * the transaction fails instead of filling at a worse price.
 */

/** Never allow more than this much slippage, whatever the limit says. */
export const MAX_GUARD_SLIPPAGE_BPS = 300;

/** USD paid per share when `usdIn` buys `tokensRaw` raw token units. `divisor` = multiplier × units per reference. */
export function pricePerShare(usdIn: number, tokensRaw: bigint | number | string, decimals: number, divisor: number): number {
  const tokens = Number(tokensRaw) / 10 ** decimals;
  return usdIn / tokens / divisor;
}

/** The highest price per share the buyer accepts. */
export function limitPerShare(fair: number, maxPremiumBps: number): number {
  return fair * (1 + maxPremiumBps / 10_000);
}

/** Slippage held back so a tick of price movement between two quotes doesn't fail the limit check. */
export const GUARD_CUSHION_BPS = 2;

/**
 * Slippage (bps) that makes the worst-case fill equal the limit price, less an
 * optional cushion (at most a quarter of the headroom). The cushion only
 * tightens the guard: the quote's worst fill is still checked against the limit.
 * Null when the current price is already at or above the limit.
 */
export function guardSlippageBps(askPerShare: number, fair: number, maxPremiumBps: number, cushionBps = 0): number | null {
  const limit = limitPerShare(fair, maxPremiumBps);
  if (!(askPerShare > 0) || !(limit > 0) || askPerShare >= limit) return null;
  const s = Math.floor((1 - askPerShare / limit) * 10_000);
  if (s < 1) return null;
  const cushion = Math.min(Math.max(0, Math.floor(cushionBps)), Math.floor(s / 4));
  return Math.min(s - cushion, MAX_GUARD_SLIPPAGE_BPS);
}

/** Worst price per share a quote can fill at: what you pay ÷ the guaranteed minimum output. */
export function worstPerShare(
  quote: { inAmount: string; otherAmountThreshold: string },
  usdcDecimals: number,
  tokenDecimals: number,
  divisor: number,
): number {
  return pricePerShare(Number(quote.inAmount) / 10 ** usdcDecimals, quote.otherAmountThreshold, tokenDecimals, divisor);
}

/** True when the worst possible fill stays within the limit (tiny tolerance for integer rounding). */
export function withinLimit(worst: number, fair: number, maxPremiumBps: number): boolean {
  return worst <= limitPerShare(fair, maxPremiumBps) * (1 + 1e-7);
}

export const LIMITS = {
  minUsd: 1,
  maxUsd: 10_000,
  minPremiumBps: 0,
  maxPremiumBps: 300,
} as const;
