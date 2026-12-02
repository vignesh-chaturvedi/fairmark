/**
 * Fair value of one share, around the clock, from CoinGecko derivatives data.
 *
 * Every stock with perpetual futures has tickers on many venues (Binance,
 * Hyperliquid, OKX, Bybit, Lighter ...). Each ticker carries the perp price and
 * the venue's index (its view of the underlying spot price).
 *
 *  - Regular US session: the venues' index prices track the live stock price,
 *    so fair value = median of fresh index prices.
 *  - Any other time (pre/post, overnight, weekends, holidays): indexes can sit
 *    on the last close, while perps keep trading. Fair value = open-interest
 *    weighted median of perp prices. That is where weekend price discovery
 *    actually happens.
 *
 * The band is the OI-weighted 25th-75th percentile of perp prices, so a wide
 * band means the venues disagree and the number deserves less trust.
 */
import type { DerivativeTicker } from "./coingecko";
import type { Session } from "./market-hours";
import { median, weightedMedian, weightedQuantile } from "./stats";

export interface VenueQuote {
  venue: string;
  exchangeId: string;
  symbol: string;
  price: number;
  index: number | null;
  fundingRate: number | null;
  openInterestUsd: number;
  volume24hUsd: number | null;
  lastTradedAt: number | null;
  /** Set when the perp is on a token (e.g. tether-gold, tesla-xstock) rather than the asset itself. */
  coinId: string | null;
  /** Why this venue was left out of the consensus, if it was. */
  excluded?: "stale" | "outlier" | "no-open-interest" | "not-perpetual" | "token-perp";
}

export const exclusionLabel: Record<NonNullable<VenueQuote["excluded"]>, string> = {
  stale: "no recent trades",
  outlier: "far from other venues",
  "no-open-interest": "no open interest",
  "not-perpetual": "dated future",
  "token-perp": "perp on a token, not the asset",
};

export type FairMethod = "index-median" | "perp-oi-median" | "none";

export interface FairValue {
  value: number | null;
  method: FairMethod;
  low: number | null;
  high: number | null;
  /** (high - low) / value, in basis points */
  bandBps: number | null;
  venuesUsed: number;
  indexMedian: number | null;
  perpMedian: number | null;
  venues: VenueQuote[];
}

export interface FairValueOptions {
  /** Tickers whose last trade is older than this are ignored. */
  maxStalenessSec?: number;
  /** Venues further than this from the cross-venue median are ignored (fraction). */
  outlierThreshold?: number;
}

export function toVenueQuotes(tickers: readonly DerivativeTicker[]): VenueQuote[] {
  return tickers.map((t) => ({
    venue: t.market,
    exchangeId: t.exchange_id,
    symbol: t.symbol,
    price: Number(t.price),
    index: typeof t.index === "number" && t.index > 0 ? t.index : null,
    fundingRate: t.funding_rate,
    openInterestUsd: t.open_interest ?? 0,
    volume24hUsd: t.volume_24h,
    lastTradedAt: t.last_traded_at,
    coinId: t.coin_id,
    excluded: t.contract_type !== "perpetual" ? "not-perpetual" : undefined,
  }));
}

export function computeFairValue(
  quotes: readonly VenueQuote[],
  session: Session,
  nowSec: number,
  opts: FairValueOptions = {},
): FairValue {
  const maxStale = opts.maxStalenessSec ?? 2 * 3600;
  const outlier = opts.outlierThreshold ?? 0.03;

  // 1. Freshness and open interest.
  const venues: VenueQuote[] = quotes.map((q) => {
    if (q.excluded) return { ...q };
    if (!Number.isFinite(q.price) || q.price <= 0) return { ...q, excluded: "outlier" as const };
    if (q.lastTradedAt == null || nowSec - q.lastTradedAt > maxStale) return { ...q, excluded: "stale" as const };
    if (!(q.openInterestUsd > 0)) return { ...q, excluded: "no-open-interest" as const };
    return { ...q };
  });

  // 2. Perps on a token (XAUT, PAXG, TSLAx...) would make fair value circular:
  //    use only perps on the asset itself whenever at least two are usable.
  const assetPerps = venues.filter((v) => !v.excluded && v.coinId == null).length;
  if (assetPerps >= 2) {
    for (const v of venues) if (!v.excluded && v.coinId != null) v.excluded = "token-perp";
  }

  // 3. Outliers versus the plain cross-venue median.
  const rough = median(venues.filter((v) => !v.excluded).map((v) => v.price));
  if (rough != null) {
    for (const v of venues) {
      if (!v.excluded && Math.abs(v.price / rough - 1) > outlier) v.excluded = "outlier";
    }
  }

  const used = venues.filter((v) => !v.excluded);
  const points = used.map((v) => ({ value: v.price, weight: v.openInterestUsd }));
  const perpMedian = weightedMedian(points);
  const indexes = used.map((v) => v.index).filter((x): x is number => x != null);
  const indexMedianRaw = median(indexes);
  // Guard against a venue reporting a nonsense index.
  const indexMedian =
    indexMedianRaw != null && perpMedian != null && Math.abs(indexMedianRaw / perpMedian - 1) <= outlier
      ? indexMedianRaw
      : null;

  let value: number | null = null;
  let method: FairMethod = "none";
  if (session === "regular" && indexMedian != null && indexes.length >= 2) {
    value = indexMedian;
    method = "index-median";
  } else if (perpMedian != null) {
    value = perpMedian;
    method = "perp-oi-median";
  }

  const low = weightedQuantile(points, 0.25);
  const high = weightedQuantile(points, 0.75);
  const bandBps = value && low != null && high != null ? ((high - low) / value) * 10_000 : null;

  return { value, method, low, high, bandBps, venuesUsed: used.length, indexMedian, perpMedian, venues };
}

export const methodLabel: Record<FairMethod, string> = {
  "index-median": "Median of venue index prices (live US session)",
  "perp-oi-median": "Open-interest-weighted median of 24/7 perp prices",
  none: "No live perpetual market",
};
