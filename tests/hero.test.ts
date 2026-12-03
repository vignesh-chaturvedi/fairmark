import { describe, expect, it } from "vitest";
import { fmtCountdown, heatStep, heroData, moodOf } from "../src/lib/hero";
import type { AssetSnapshot } from "../src/lib/snapshot";

describe("heatStep", () => {
  it("matches the map's seven colour steps", () => {
    expect(heatStep(0)).toBe(3);
    expect(heatStep(-15)).toBe(3);
    expect(heatStep(15)).toBe(3);
    expect(heatStep(-16)).toBe(2);
    expect(heatStep(-30)).toBe(1);
    expect(heatStep(-60)).toBe(0);
    expect(heatStep(16)).toBe(4);
    expect(heatStep(30)).toBe(5);
    expect(heatStep(200)).toBe(6);
  });
});

describe("moodOf", () => {
  it("reads the balance of cheap, fair and rich", () => {
    expect(moodOf({ cheap: 1, fair: 8, rich: 1 })).toBe("Mostly fair");
    expect(moodOf({ cheap: 15, fair: 18, rich: 5 })).toBe("Leaning cheap");
    expect(moodOf({ cheap: 2, fair: 3, rich: 9 })).toBe("Leaning rich");
    expect(moodOf({ cheap: 5, fair: 4, rich: 4 })).toBe("Mixed");
    expect(moodOf({ cheap: 0, fair: 0, rich: 0 })).toBe("No quotes yet");
  });
});

describe("fmtCountdown", () => {
  it("shows hours only when there are some, and never goes negative", () => {
    expect(fmtCountdown((4 * 3600 + 41 * 60 + 7) * 1000)).toBe("4h 41m 07s");
    expect(fmtCountdown((12 * 60 + 5) * 1000)).toBe("12m 05s");
    expect(fmtCountdown(-5000)).toBe("0m 00s");
  });
});

function asset(premium: number | null, opts: { indicative?: boolean; noFair?: boolean } = {}): AssetSnapshot {
  const token = {
    mint: "m",
    premiumBps: premium == null ? null : { ask: premium, bid: premium, mid: premium },
    quote: opts.indicative ? null : { spreadBps: 2 },
    pools: opts.indicative ? [{ lastTradePremiumBps: premium, counter: "USD", reserveUsd: 1 }] : [],
  };
  return {
    fair: { value: opts.noFair ? null : 100, venuesUsed: opts.noFair ? 0 : 40 },
    bestBuy: opts.indicative || premium == null ? null : { mint: "m" },
    tokens: [token],
    liquidityUsd: 1,
  } as unknown as AssetSnapshot;
}

describe("heroData", () => {
  it("counts only executable quotes, like the map's colours", () => {
    const d = heroData([asset(-40), asset(-20), asset(5), asset(70), asset(-90, { indicative: true }), asset(null, { noFair: true })]);
    expect(d.counts).toEqual({ cheap: 2, fair: 1, rich: 1 });
    expect(d.buckets).toEqual([0, 1, 1, 1, 0, 0, 1]);
    expect(d.priced).toBe(5);
    expect(d.perpQuotes).toBe(200);
    // Every token with a Jupiter quote counts, including one whose stock has no fair value yet.
    expect(d.tokensQuoted).toBe(5);
  });
});
