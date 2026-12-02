import { describe, expect, it } from "vitest";
import { computeFairValue, type VenueQuote } from "../src/lib/fair-value";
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
