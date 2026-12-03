import { describe, expect, it } from "vitest";
import { guardSlippageBps, limitPerShare, pricePerShare, withinLimit, worstPerShare } from "../src/lib/buy-guard";

// Live Jupiter quote, 2 Dec 2026: $100 USDC -> 0.23867153 TSLAx (8 decimals), 20 bps slippage.
const quote = { inAmount: "100000000", outAmount: "23867153", otherAmountThreshold: "23819419" };

describe("pricing a quote per share", () => {
  it("converts raw amounts to a price per share", () => {
    expect(pricePerShare(100, quote.outAmount, 8, 1)).toBeCloseTo(418.986, 3);
  });
  it("divides by the multiplier for dividend-adjusted tokens", () => {
    expect(pricePerShare(100, 13_426_000, 8, 1.007474)).toBeCloseTo(100 / 0.13426 / 1.007474, 6);
  });
  it("worst case uses the guaranteed minimum output", () => {
    expect(worstPerShare(quote, 6, 8, 1)).toBeCloseTo(100 / 0.23819419, 6);
  });
});

describe("guard slippage", () => {
  const fair = 420;
  it("sets slippage so the worst fill equals fair + limit", () => {
    const ask = 419; // 23.8 bps under fair
    const s = guardSlippageBps(ask, fair, 25)!;
    expect(s).toBeGreaterThan(0);
    const worst = ask / (1 - s / 10_000);
    expect(worst).toBeLessThanOrEqual(limitPerShare(fair, 25));
    // One more basis point of slippage would break the limit.
    expect(ask / (1 - (s + 1) / 10_000)).toBeGreaterThan(limitPerShare(fair, 25));
  });
  it("holds back a small cushion so a tick of movement between quotes still fits", () => {
    const ask = 419; // headroom of ~47 bps of slippage at a 25 bps limit
    const s = guardSlippageBps(ask, fair, 25)!;
    const cushioned = guardSlippageBps(ask, fair, 25, 2)!;
    expect(cushioned).toBe(s - 2);
    // A price 1 bp worse on the re-quote still keeps the worst fill inside the limit.
    expect((ask * 1.0001) / (1 - cushioned / 10_000)).toBeLessThanOrEqual(limitPerShare(fair, 25));
    // Never more than a quarter of tight headroom: 3 bps of room keeps all 3.
    const tightAsk = limitPerShare(fair, 25) * (1 - 3.5 / 10_000);
    expect(guardSlippageBps(tightAsk, fair, 25, 2)).toBe(3);
  });
  it("refuses when the price is already above the limit", () => {
    expect(guardSlippageBps(421.5, fair, 25)).toBeNull(); // +35.7 bps
  });
  it("caps slippage on very generous limits", () => {
    expect(guardSlippageBps(400, fair, 300)).toBe(300);
  });
  it("checks a quote's worst case against the limit", () => {
    const worst = worstPerShare(quote, 6, 8, 1); // ~419.83
    expect(withinLimit(worst, 419.5, 10)).toBe(true); // limit 419.92
    expect(withinLimit(worst, 419.0, 10)).toBe(false); // limit 419.42
  });
});
