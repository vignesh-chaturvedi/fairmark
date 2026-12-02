import { describe, expect, it } from "vitest";
import type { MintFacts } from "../src/lib/solana/mint";
import { tokenSnapshot } from "../src/lib/snapshot";
import { unitInfo } from "../src/lib/units";
import type { UniverseToken } from "../src/lib/universe";

const tok = (mint: string, issuerId: string): UniverseToken => ({
  mint,
  coinId: "x",
  symbol: "X",
  name: "X",
  issuerId,
  issuerName: issuerId,
  decimals: 8,
  liquidityUsd: 1,
  pools: [],
});
const quote = (mid: number) => ({ sizeUsd: 1000, askPerRaw: mid, bidPerRaw: mid, midPerRaw: mid, spreadBps: 0, route: [] });
const facts = (multiplier: number) => ({ multiplier, decimals: 8 }) as MintFacts;
const VNXAU = "9TPL8droGJ7jThsq4momaoz6uhTcvX2SeMqipoPmNa8R";

describe("unitInfo", () => {
  it("compares verified stock issuers one share per token", () => {
    expect(unitInfo({ rwaId: "tesla", assetType: "stock" }, { mint: "m", issuerId: "xstocks-ecosystem" })).toEqual({
      comparable: true,
      unitsPerReference: 1,
      note: null,
    });
  });
  it("does not compare pre-IPO tokens", () => {
    const u = unitInfo({ rwaId: "openai-pre-ipo", assetType: "stock" }, { mint: "m", issuerId: "prestocks-ecosystem" });
    expect(u.comparable).toBe(false);
  });
  it("converts gram-denominated gold to troy ounces", () => {
    const u = unitInfo({ rwaId: "gold", assetType: "commodity" }, { mint: VNXAU, issuerId: "vnx-ecosystem" });
    expect(u.unitsPerReference).toBeCloseTo(1 / 31.1034768, 12);
  });
  it("flags unknown issuers but still compares them", () => {
    const u = unitInfo({ rwaId: "tesla", assetType: "stock" }, { mint: "m", issuerId: "someone-new" });
    expect(u.comparable).toBe(true);
    expect(u.note).toMatch(/not independently verified/);
  });
});

describe("tokenSnapshot with units", () => {
  it("prices VNXAU per ounce: 115.298 per gram vs 3581.71 per ounce is ~+12.5 bps", () => {
    const units = unitInfo({ rwaId: "gold", assetType: "commodity" }, { mint: VNXAU, issuerId: "vnx" });
    const s = tokenSnapshot({ tok: tok(VNXAU, "vnx"), fairValue: 3581.71, facts: facts(1), quote: quote(115.298), units, poolLive: new Map(), solUsd: null });
    expect(s.perShare!.mid).toBeCloseTo(115.298 * 31.1034768, 6);
    expect(s.premiumBps!.mid).toBeCloseTo(12.5, 0);
    expect(s.suspect).toBe(false);
  });

  it("gives no premium for non-comparable tokens", () => {
    const units = unitInfo({ rwaId: "openai-pre-ipo", assetType: "stock" }, { mint: "m", issuerId: "prestocks-ecosystem" });
    const s = tokenSnapshot({ tok: tok("m", "prestocks-ecosystem"), fairValue: 1309.53, facts: facts(1.4861347), quote: quote(1320.66), units, poolLive: new Map(), solUsd: null });
    expect(s.premiumBps).toBeNull();
    expect(s.suspect).toBe(false);
    expect(s.perShare!.mid).toBeCloseTo(1320.66 / 1.4861347, 6);
  });

  it("marks a >10% gap on a comparable token as a suspected unit mismatch", () => {
    const units = unitInfo({ rwaId: "tesla", assetType: "stock" }, { mint: "m", issuerId: "xstocks-ecosystem" });
    const s = tokenSnapshot({ tok: tok("m", "xstocks-ecosystem"), fairValue: 400, facts: facts(1), quote: quote(300), units, poolLive: new Map(), solUsd: null });
    expect(s.suspect).toBe(true);
  });
});
