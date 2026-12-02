/**
 * Valuing a wallet's stock tokens around the clock.
 *
 * Indexers and wallets disagree about "how many shares" a dividend-adjusted
 * token is: CoinGecko's balance is the raw amount, while wallet apps show
 * raw × multiplier. Everything here works in raw tokens and converts once:
 *
 *   shares        = raw tokens × divisor        (divisor = multiplier × units per reference)
 *   value at fair = shares × fair value per share
 *   exit value    = USDC a real sell of the whole raw balance returns (Jupiter)
 */

export interface PositionInput {
  rawTokens: number;
  divisor: number;
  fairPerShare: number | null;
  /** Market price per raw token (CoinGecko) */
  marketPricePerRaw: number | null;
  /** USDC a sell of the full balance returns, if quoted */
  exitUsd: number | null;
  /** CoinGecko's unrealized PnL for this token (marked at its market price) */
  unrealizedMarketUsd: number | null;
}

export interface PositionValues {
  shares: number;
  fairValueUsd: number | null;
  marketValueUsd: number | null;
  exitPerShare: number | null;
  /** Exit price per share vs fair value, in bps (negative: you'd sell below fair) */
  exitVsFairBps: number | null;
  /** Cost basis implied by CoinGecko's PnL (market value − its unrealized PnL) */
  costBasisUsd: number | null;
  /** The same PnL, marked at fair value instead of the last market price */
  unrealizedAtFairUsd: number | null;
}

/**
 * CoinGecko computes PnL from the wallet's DEX trades with its own lot
 * accounting; we keep its cost basis and only change the mark, so the two
 * figures reconcile exactly: PnL at fair = PnL at market + (fair − market).
 */
export function valuePosition(p: PositionInput): PositionValues {
  const shares = p.rawTokens * p.divisor;
  const fairValueUsd = p.fairPerShare != null ? shares * p.fairPerShare : null;
  const marketValueUsd = p.marketPricePerRaw != null ? p.rawTokens * p.marketPricePerRaw : null;
  const exitPerShare = p.exitUsd != null && shares > 0 ? p.exitUsd / shares : null;
  const exitVsFairBps = exitPerShare != null && p.fairPerShare ? (exitPerShare / p.fairPerShare - 1) * 10_000 : null;
  const costBasisUsd = marketValueUsd != null && p.unrealizedMarketUsd != null ? marketValueUsd - p.unrealizedMarketUsd : null;
  const unrealizedAtFairUsd = fairValueUsd != null && costBasisUsd != null ? fairValueUsd - costBasisUsd : null;
  return { shares, fairValueUsd, marketValueUsd, exitPerShare, exitVsFairBps, costBasisUsd, unrealizedAtFairUsd };
}

export function sum(values: Array<number | null>): number | null {
  const xs = values.filter((v): v is number => v != null && Number.isFinite(v));
  return xs.length ? xs.reduce((a, b) => a + b, 0) : null;
}
