import { describe, expect, it } from "vitest";
import { sum, valuePosition } from "../src/lib/positions";

// A real SPYx holding seen through CoinGecko's wallet balances on 2 Dec 2026:
// 4,787.74602032 raw tokens at $741.2585 per raw token, multiplier 1.007474126658766.
const MULT = 1.007474126658766;

describe("valuePosition", () => {
  const base = { rawTokens: 4787.74602032, divisor: MULT, fairPerShare: 736.97, marketPricePerRaw: 741.2585286408, exitUsd: null, unrealizedMarketUsd: null };

  it("counts shares the way a wallet shows them (raw × multiplier)", () => {
    expect(valuePosition(base).shares).toBeCloseTo(4787.74602032 * MULT, 6);
  });

  it("values at fair per share and at market per raw token", () => {
    const v = valuePosition(base);
    expect(v.fairValueUsd).toBeCloseTo(4787.74602032 * MULT * 736.97, 4);
    expect(v.marketValueUsd).toBeCloseTo(4787.74602032 * 741.2585286408, 4);
    // Both are the same order of magnitude: the multiplier is what reconciles them.
    expect(Math.abs(v.fairValueUsd! / v.marketValueUsd! - 1)).toBeLessThan(0.002);
  });

  it("prices a full exit against fair value", () => {
    const shares = 4787.74602032 * MULT;
    const v = valuePosition({ ...base, exitUsd: shares * 736.97 * (1 - 0.0085) });
    expect(v.exitVsFairBps).toBeCloseTo(-85, 6);
  });

  it("keeps CoinGecko's cost basis and only changes the mark", () => {
    // KOx in a real wallet: value $33.9482 at market, CoinGecko unrealized +$0.3299.
    const ko = { rawTokens: 0.34979333, divisor: 1.026514, fairPerShare: 94.6, marketPricePerRaw: 97.0521, exitUsd: null, unrealizedMarketUsd: 0.32993 };
    const v = valuePosition(ko);
    expect(v.costBasisUsd).toBeCloseTo(0.34979333 * 97.0521 - 0.32993, 8);
    expect(v.unrealizedAtFairUsd).toBeCloseTo(0.32993 + (v.fairValueUsd! - v.marketValueUsd!), 8);
  });

  it("leaves fair-based numbers empty without a fair value", () => {
    const v = valuePosition({ ...base, fairPerShare: null, unrealizedMarketUsd: 12, exitUsd: 1 });
    expect(v.fairValueUsd).toBeNull();
    expect(v.exitVsFairBps).toBeNull();
    expect(v.unrealizedAtFairUsd).toBeNull();
  });
});

describe("sum", () => {
  it("ignores missing values and returns null when nothing is known", () => {
    expect(sum([1, null, 2])).toBe(3);
    expect(sum([null, null])).toBeNull();
  });
});
