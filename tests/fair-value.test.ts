import { describe, expect, it } from "vitest";
import { computeFairValue, fairValueNow, liveKey, tickersAt, type VenueQuote } from "../src/lib/fair-value";
import { weightedMedian, weightedQuantile } from "../src/lib/stats";

const NOW = 1_800_000_000;

const q = (venue: string, price: number, oi: number, index: number | null, ageSec = 30): VenueQuote => ({
  venue,
  exchangeId: venue.toLowerCase(),
  symbol: "TSLA",
  price,
  index,
  fundingRate: 0,
  openInterestUsd: oi,
  volume24hUsd: null,
  lastTradedAt: NOW - ageSec,
  coinId: null,
});

const venues: VenueQuote[] = [
  q("Binance", 421.86, 45e6, 422.08),
  q("Hyperliquid", 421.35, 29e6, 421.32),
  q("OKX", 421.72, 12e6, 422.0),
  q("Bybit", 421.77, 6e6, 421.9),
  q("Bad", 560, 50e6, 560), // outlier
  q("Stale", 400, 10e6, 400, 6 * 3600), // stale
  q("NoOI", 421.5, 0, 421.5),
];

describe("weighted statistics", () => {
  it("weighted median follows the heaviest weights", () => {
    expect(weightedMedian([{ value: 1, weight: 1 }, { value: 2, weight: 1 }, { value: 3, weight: 10 }])).toBe(3);
  });
  it("quantiles are ordered", () => {
    const pts = [1, 2, 3, 4, 5].map((v) => ({ value: v, weight: 1 }));
    expect(weightedQuantile(pts, 0.25)).toBe(2);
    expect(weightedQuantile(pts, 0.75)).toBe(4);
  });
});

describe("computeFairValue", () => {
  it("drops stale, zero-OI and outlier venues", () => {
    const fv = computeFairValue(venues, "closed", NOW);
    const ex = Object.fromEntries(fv.venues.map((v) => [v.venue, v.excluded ?? "used"]));
    expect(ex).toMatchObject({ Bad: "outlier", Stale: "stale", NoOI: "no-open-interest", Binance: "used" });
    expect(fv.venuesUsed).toBe(4);
  });

  it("uses the OI-weighted perp median when the US market is closed", () => {
    const fv = computeFairValue(venues, "closed", NOW);
    expect(fv.method).toBe("perp-oi-median");
    // Sorted by price with OI weights 29M, 12M, 6M, 45M (total 92M): the
    // cumulative weight first reaches half (46M) at Bybit's 421.77.
    expect(fv.value).toBe(421.77);
  });

  it("uses the median venue index during the regular session", () => {
    const fv = computeFairValue(venues, "regular", NOW);
    expect(fv.method).toBe("index-median");
    expect(fv.value).toBeCloseTo((421.9 + 422.0) / 2, 6);
    expect(fv.bandBps).toBeGreaterThan(0);
  });

  it("ignores perps on tokens (e.g. tether-gold) when perps on the asset exist", () => {
    const tokenPerp = { ...q("TokenVenue", 418, 900e6, 418), coinId: "tesla-xstock" };
    const fv = computeFairValue([...venues, tokenPerp], "closed", NOW);
    expect(fv.venues.find((v) => v.venue === "TokenVenue")?.excluded).toBe("token-perp");
    expect(fv.value).toBe(421.77);
  });

  it("falls back to token perps when they are all there is", () => {
    const only = [{ ...q("A", 100, 1e6, 100), coinId: "pax-gold" }, { ...q("B", 101, 1e6, 101), coinId: "pax-gold" }];
    expect(computeFairValue(only, "closed", NOW).venuesUsed).toBe(2);
  });

  it("returns no value without usable venues", () => {
    const fv = computeFairValue([q("Stale", 400, 1e6, 400, 99_999)], "regular", NOW);
    expect(fv.value).toBeNull();
    expect(fv.method).toBe("none");
  });
});

describe("rolling the consensus forward with live venue prices", () => {
  // CoinGecko's tickers were taken ~11 minutes ago; since then the stock fell 2%.
  const AT = NOW - 660;
  const v = (exchangeId: string, price: number, oi: number, at = AT): VenueQuote => ({
    venue: exchangeId,
    exchangeId,
    symbol: `${exchangeId}-TSLA`,
    price,
    index: price,
    fundingRate: 0,
    openInterestUsd: oi,
    volume24hUsd: null,
    lastTradedAt: at,
    coinId: null,
  });
  const quotes = [v("binance", 400, 50e6), v("okx", 400.4, 10e6), v("gate", 399.8, 8e6), v("mexc", 400.2, 6e6), v("hl", 401, 9e6, NOW - 1800)];
  const live = (entries: Array<[string, number, number?]>) =>
    new Map(entries.map(([ex, price, at = NOW - 5]) => [liveKey(ex, `${ex}-TSLA`), { price, at }]));

  it("dates CoinGecko's data by its tickers' last trades", () => {
    expect(tickersAt(quotes)).toBe(AT);
  });

  it("moves the consensus by the median live move of the venues", () => {
    const fv = fairValueNow(quotes, live([["okx", 392.39], ["gate", 391.8], ["mexc", 392.2]]), NOW);
    expect(fv.consensus).toBe(400);
    expect(fv.live?.factor).toBeCloseTo(0.98, 3);
    expect(fv.value).toBeCloseTo(392, 0);
    expect(fv.low! / fv.consensus!).toBeCloseTo(fv.value! / 400 * (computeFairValue(quotes, "closed", NOW).low! / 400), 6);
    expect(fv.asOf).toBe(NOW - 5);
    expect(fv.dataAt).toBe(AT);
  });

  it("ignores venues whose ticker is from another moment, implausible moves and outliers", () => {
    // hl's CoinGecko ticker is 30 minutes old; gate's live price is a broken feed; mexc disagrees with the others.
    const fv = fairValueNow(quotes, live([["hl", 300], ["okx", 392.39], ["gate", 9000], ["mexc", 380], ["binance", 392]]), NOW);
    expect(fv.live?.venues.map((x) => x.exchangeId).sort()).toEqual(["binance", "okx"]);
    expect(fv.live?.factor).toBeCloseTo(0.98, 3);
  });

  it("keeps CoinGecko's consensus, dated, when no venue has a usable live price", () => {
    const fv = fairValueNow(quotes, live([["okx", 392, AT - 60]]), NOW); // older than the ticker
    expect(fv.live).toBeNull();
    expect(fv.value).toBe(fv.consensus);
    expect(fv.asOf).toBe(AT);
  });

  it("uses the rule for the session the tickers were taken in", () => {
    // 9:31 ET now, but the tickers are from 9:20 (pre-market): perp median, not the index median.
    const now = Date.parse("2026-12-07T14:31:00Z") / 1000;
    const pre = quotes.slice(0, 4).map((x) => ({ ...x, lastTradedAt: now - 660, index: 410 }));
    expect(fairValueNow(pre, new Map(), now).method).toBe("perp-oi-median");
    expect(computeFairValue(pre, "regular", now).method).toBe("index-median");
  });
});
