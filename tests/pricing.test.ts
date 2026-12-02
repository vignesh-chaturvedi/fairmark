import { describe, expect, it } from "vitest";
import type { OnchainPool } from "../src/lib/coingecko";
import type { MintFacts } from "../src/lib/solana/mint";
import { lastTradePriceInUsd, premium, tokenSnapshot } from "../src/lib/snapshot";
import type { UniverseToken } from "../src/lib/universe";
import type { UnitInfo } from "../src/lib/units";

const ONE: UnitInfo = { comparable: true, unitsPerReference: 1, note: null };

// Live numbers captured on 1 Dec 2026 during the US session.
const SPYX = "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const FAIR_SPY = 739.12; // CoinGecko perps consensus
const MULT = 1.007474126658766; // SPYx scaledUiAmount multiplier read from the mint

const token: UniverseToken = {
  mint: SPYX,
  coinId: "sp500-xstock",
  symbol: "SPYx",
  name: "SP500 xStock",
  issuerId: "xstocks-ecosystem",
  issuerName: "xStocks",
  decimals: 8,
  liquidityUsd: 2_700_000,
  pools: [
    { address: "6truu3rZuiB9rKQg4VYC3Dt3QwV7DgwGqXrYUcrvnDDE", name: "SPYx / USDC", dex: "raydium-clmm", baseMint: SPYX, quoteMint: USDC, reserveUsd: 1_970_000 },
  ],
};

const facts = { multiplier: MULT, decimals: 8 } as MintFacts;

const pool = (baseUsd: string, quoteUsd: string): OnchainPool => ({
  id: "solana_6truu3rZuiB9rKQg4VYC3Dt3QwV7DgwGqXrYUcrvnDDE",
  type: "pool",
  attributes: {
    address: "6truu3rZuiB9rKQg4VYC3Dt3QwV7DgwGqXrYUcrvnDDE",
    name: "SPYx / USDC",
    pool_created_at: null,
    base_token_price_usd: baseUsd,
    quote_token_price_usd: quoteUsd,
    base_token_price_quote_token: null,
    quote_token_price_base_token: null,
    reserve_in_usd: "1970000",
    volume_usd: { h24: "2400000" },
  },
  relationships: {
    base_token: { data: { id: `solana_${SPYX}` } },
    quote_token: { data: { id: `solana_${USDC}` } },
    dex: { data: { id: "raydium-clmm" } },
  },
});

describe("per-share pricing", () => {
  it("divides the raw-token price by the onchain multiplier", () => {
    // Jupiter round trip for $50 of SPYx, 1 Dec 2026.
    const quote = { sizeUsd: 50, askPerRaw: 744.889, bidPerRaw: 744.782, midPerRaw: 744.8355, spreadBps: 1.4, route: ["Phoenix"] };
    const snap = tokenSnapshot({ tok: token, fairValue: FAIR_SPY, facts, quote, units: ONE, poolLive: new Map(), solUsd: null });
    // A naive comparison (raw price vs fair) shows a ~77 bps premium ...
    expect(premium(quote.midPerRaw, FAIR_SPY)).toBeGreaterThan(70);
    // ... but per share it is ~2.6 bps.
    expect(snap.perShare!.mid).toBeCloseTo(744.8355 / MULT, 6);
    expect(snap.premiumBps!.mid).toBeCloseTo(2.57, 1);
    expect(snap.premiumBps!.ask).toBeGreaterThan(snap.premiumBps!.bid);
  });

  it("removes the indexer's off-peg USDC price from last-trade prices", () => {
    // Indexer said base $748.447 with USDC at $1.00460: the trade was at 745.02 USDC.
    const p = pool("748.447", "1.00460");
    expect(lastTradePriceInUsd(p, SPYX, 1)).toBeCloseTo(748.447 / 1.0046, 6);
    const snap = tokenSnapshot({ tok: token, fairValue: FAIR_SPY, facts, quote: null, units: ONE, poolLive: new Map([[p.attributes.address, p]]), solUsd: null });
    expect(snap.pools[0].counter).toBe("USD");
    expect(snap.pools[0].lastTradePerShare).toBeCloseTo(748.447 / 1.0046 / MULT, 6);
  });

  it("does not compare a pool that has not traded in 24h", () => {
    const p = pool("2280.92", "1.0");
    p.attributes.volume_usd = { h24: "0" };
    const snap = tokenSnapshot({ tok: token, fairValue: FAIR_SPY, facts, quote: null, units: ONE, poolLive: new Map([[p.attributes.address, p]]), solUsd: null });
    expect(snap.pools[0].stale).toBe(true);
    expect(snap.pools[0].lastTradePremiumBps).toBeNull();
  });

  it("leaves premiums empty without a fair value", () => {
    const quote = { sizeUsd: 1000, askPerRaw: 1, bidPerRaw: 1, midPerRaw: 1, spreadBps: 0, route: [] };
    expect(tokenSnapshot({ tok: token, fairValue: null, facts, quote, units: ONE, poolLive: new Map(), solUsd: null }).premiumBps).toBeNull();
  });
});
