import { describe, expect, it } from "vitest";
import { bps, funding, multiplier, pctDelta, premiumVerdict, price, relativeTime, usdValue } from "../src/lib/format";

describe("usdValue", () => {
  it("handles missing and invalid values", () => {
    for (const x of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) expect(usdValue(x)).toBe("--");
  });
  it("zero, tiny and abbreviations", () => {
    expect(usdValue(0)).toBe("$0.00");
    expect(usdValue(0.004)).toBe("<$0.01");
    expect(usdValue(1234.5)).toBe("$1.2K");
    expect(usdValue(2_381_014)).toBe("$2.4M");
    expect(usdValue(1.52e12)).toBe("$1.5T");
    expect(usdValue(1234.5, false)).toBe("$1,234.50");
  });
});

describe("price", () => {
  it("never abbreviates and keeps cents", () => {
    expect(price(84_000)).toBe("$84,000.00");
    expect(price(739.419)).toBe("$739.42");
    expect(price(12.3456)).toBe("$12.346");
    expect(price(null)).toBe("--");
  });
});

describe("bps (signed delta)", () => {
  it("signs non-zero values and never shows a signed zero", () => {
    expect(bps(2.57)).toBe("+2.6 bps");
    expect(bps(-32.1)).toBe("-32.1 bps");
    expect(bps(0)).toBe("0.0 bps");
    expect(bps(-0.01)).toBe("-<0.1 bps");
    expect(bps(1234.56)).toBe("+1,234.6 bps");
    expect(bps(undefined)).toBe("--");
  });
});

describe("other formats", () => {
  it("percent deltas", () => {
    expect(pctDelta(0.0017294)).toBe("+0.17%");
    expect(pctDelta(0)).toBe("0.00%");
  });
  it("multiplier and funding", () => {
    expect(multiplier(1.007474126658766)).toBe("×1.007474");
    expect(funding(0.000625)).toBe("+0.0006%");
    expect(funding(0)).toBe("0.0000%");
  });
  it("relative time", () => {
    const now = new Date("2026-12-05T15:00:00Z");
    expect(relativeTime("2026-12-07T14:30:00Z", now)).toBe("in 1d 23h");
    expect(relativeTime("2026-12-05T14:57:00Z", now)).toBe("3m ago");
  });
  it("premium verdicts use words, not just color", () => {
    expect(premiumVerdict(8).label).toBe("Fair");
    expect(premiumVerdict(40).label).toBe("Rich");
    expect(premiumVerdict(-40).label).toBe("Cheap");
    expect(premiumVerdict(null).label).toBe("No quote");
  });
});
