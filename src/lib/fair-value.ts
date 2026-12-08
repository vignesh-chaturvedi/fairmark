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
 *
 * CoinGecko serves these tickers about 11 minutes after the fact (every
 * ticker's last trade is 10+ minutes back), while Jupiter quotes are live. So
 * fairValueNow picks the rule for the session the tickers were taken in, then
 * rolls the consensus forward by how far the same venues' own contracts have
 * moved since, from their live public prices (see ./live-perps).
 */
import type { DerivativeTicker } from "./coingecko";
import { classifySession, type Session } from "./market-hours";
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
  /** Unix seconds: when CoinGecko's tickers behind the consensus were taken (OI-weighted median of their last trades). */
  dataAt: number | null;
  /** Unix seconds: the moment `value` reflects (the live prices it was rolled forward with, else dataAt). */
  asOf: number | null;
  /** CoinGecko's consensus before rolling forward. */
  consensus: number | null;
  /** How the consensus was rolled forward to now, if it was. */
  live: LiveRoll | null;
}

/** A venue's own contract price right now, from its public API. */
export interface LivePerp {
  price: number;
  /** Unix seconds. */
  at: number;
}
/** Live perp prices keyed by liveKey(CoinGecko exchange id, CoinGecko symbol). */
export type LivePerps = ReadonlyMap<string, LivePerp>;
export const liveKey = (exchangeId: string, symbol: string) => `${exchangeId}|${symbol}`;

export interface LiveRoll {
  /** Median of the venues' moves since their CoinGecko tickers: value = consensus x factor. */
  factor: number;
  venues: Array<{ exchangeId: string; venue: string; symbol: string; then: number; now: number; move: number }>;
}

/** A venue's CoinGecko ticker must be from about the same moment as the consensus for its move to apply. */
export const LIVE_MAX_SKEW_SEC = 5 * 60;
/** A bigger move than this since the ticker means a wrong contract or a broken feed, not the market. */
export const LIVE_MAX_MOVE = 0.25;
/** Venues whose move is further than this from the median move are left out. */
export const LIVE_AGREE = 0.01;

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
  const dataAt = tickersAt(used);

  return {
    value,
    method,
    low,
    high,
    bandBps,
    venuesUsed: used.length,
    indexMedian,
    perpMedian,
    venues,
    dataAt,
    asOf: dataAt,
    consensus: value,
    live: null,
  };
}

/** When CoinGecko's tickers were taken: the open-interest-weighted median of their last trades (unix seconds). */
export function tickersAt(quotes: readonly VenueQuote[]): number | null {
  const at = weightedMedian(
    quotes.filter((q) => q.lastTradedAt != null && q.openInterestUsd > 0).map((q) => ({ value: q.lastTradedAt!, weight: q.openInterestUsd })),
  );
  return at == null ? null : Math.round(at);
}

/**
 * Roll the consensus forward to now: each consensus venue with a live price moved
 * by live / ticker price since its CoinGecko ticker; the consensus moves by the
 * median of those moves. Only venues whose ticker is from the consensus's moment,
 * whose live price is newer and whose move is plausible count, and outliers
 * against the median move are dropped. Without any, the consensus stands.
 */
export function rollForward(fair: FairValue, live: LivePerps): FairValue {
  if (fair.value == null || fair.dataAt == null || live.size === 0) return fair;
  const moves: Array<LiveRoll["venues"][number] & { at: number }> = [];
  for (const v of fair.venues) {
    if (v.excluded || v.lastTradedAt == null || !(v.price > 0)) continue;
    if (Math.abs(v.lastTradedAt - fair.dataAt) > LIVE_MAX_SKEW_SEC) continue;
    const l = live.get(liveKey(v.exchangeId, v.symbol));
    if (!l || !(l.price > 0) || l.at <= v.lastTradedAt) continue;
    const move = l.price / v.price;
    if (Math.abs(move - 1) > LIVE_MAX_MOVE) continue;
    moves.push({ exchangeId: v.exchangeId, venue: v.venue, symbol: v.symbol, then: v.price, now: l.price, move, at: l.at });
  }
  const mid = median(moves.map((m) => m.move));
  if (mid == null) return fair;
  const agree = moves.filter((m) => Math.abs(m.move / mid - 1) <= LIVE_AGREE);
  const factor = median(agree.map((m) => m.move));
  if (factor == null) return fair;
  const scale = (x: number | null) => (x == null ? null : x * factor);
  return {
    ...fair,
    value: fair.value * factor,
    low: scale(fair.low),
    high: scale(fair.high),
    asOf: Math.round(median(agree.map((m) => m.at))!),
    live: {
      factor,
      venues: agree.map((m) => ({ exchangeId: m.exchangeId, venue: m.venue, symbol: m.symbol, then: m.then, now: m.now, move: m.move })),
    },
  };
}

/**
 * Fair value now: CoinGecko's consensus under the rule for the session its tickers
 * were taken in (right after the bell they still show the pre-market), rolled
 * forward to now with live venue prices.
 */
export function fairValueNow(quotes: readonly VenueQuote[], live: LivePerps, nowSec: number, opts: FairValueOptions = {}): FairValue {
  const at = tickersAt(quotes) ?? nowSec;
  return rollForward(computeFairValue(quotes, classifySession(new Date(at * 1000)), nowSec, opts), live);
}

export const methodLabel: Record<FairMethod, string> = {
  "index-median": "Median of venue index prices (live US session)",
  "perp-oi-median": "Open-interest-weighted median of 24/7 perp prices",
  none: "No live perpetual market",
};
