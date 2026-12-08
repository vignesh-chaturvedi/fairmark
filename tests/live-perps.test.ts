import { describe, expect, it } from "vitest";
import { liveKey } from "../src/lib/fair-value";
import { FEEDS, parseFeed } from "../src/lib/live-perps";

const feed = (id: string) => FEEDS.find((f) => f.exchangeId === id)!;
const NOW = 1_800_000_000;

describe("live perp feeds", () => {
  it("keys every venue's prices by CoinGecko's exchange id and symbol", () => {
    const okx = parseFeed(feed("okex_swap"), { data: [{ instId: "TSLA-USDT-SWAP", last: "366.16", ts: "1799999990000" }] }, NOW);
    expect(okx.get(liveKey("okex_swap", "TSLA-USDT-SWAP"))).toEqual({ price: 366.16, at: 1_799_999_990 });

    const gate = parseFeed(feed("gate_futures"), [{ contract: "TSLA_USDT", last: "366.43" }], NOW);
    expect(gate.get(liveKey("gate_futures", "TSLA_USDT"))).toEqual({ price: 366.43, at: NOW });

    const bitget = parseFeed(feed("bitget_futures"), { data: [{ symbol: "TSLAUSDT", lastPr: "366.23", ts: "1799999995000" }] }, NOW);
    expect(bitget.get(liveKey("bitget_futures", "TSLAUSDT_UMCBL"))?.price).toBe(366.23);

    const mexc = parseFeed(feed("mxc_futures"), { data: [{ symbol: "SPCXSTOCK_USDT", lastPrice: 128.35, timestamp: 1799999998000 }] }, NOW);
    expect(mexc.get(liveKey("mxc_futures", "SPCXSTOCK_USDT"))?.at).toBe(1_799_999_998);
  });

  it("drops rows without a usable price and survives unexpected bodies", () => {
    expect(parseFeed(feed("okex_swap"), { data: [{ instId: "X-USDT-SWAP", last: "" }, { instId: "Y", last: "0" }] }, NOW).size).toBe(0);
    expect(parseFeed(feed("gate_futures"), { error: "nope" }, NOW).size).toBe(0);
    expect(parseFeed(feed("mxc_futures"), null, NOW).size).toBe(0);
  });
});
