import { describe, expect, it } from "vitest";
import { assetFromRecording, type AssetSnapshot, type Snapshot, type TokenSnapshot } from "../src/lib/snapshot";

const token = (mint: string, over: Partial<TokenSnapshot> = {}) =>
  ({ mint, symbol: mint.toUpperCase(), decimals: 8, quote: null, ...over }) as TokenSnapshot;
const quoted = { sizeUsd: 1_000, askPerRaw: 1, bidPerRaw: 1, midPerRaw: 1, spreadBps: 10, route: ["Raydium"] };
const asset = (rwaId: string, tokens: TokenSnapshot[]) => ({ rwaId, symbol: rwaId.toUpperCase(), tokens }) as unknown as AssetSnapshot;

const recording = (assets: AssetSnapshot[], warnings: string[] = []): Snapshot => ({
  t: "2026-12-12T01:14:28.074Z",
  session: "closed",
  sessionLabel: "Weekend: US market closed",
  nextRegularOpen: "2026-12-14T14:30:00.000Z",
  dataAccess: "pro",
  quoteSizeUsd: 1_000,
  assets,
  warnings,
});

describe("one asset from the recorder's snapshot", () => {
  it("keeps only that asset, with the recording's time and its own failed quotes", () => {
    const snap = recording(
      [
        asset("tesla", [token("tslax", { quote: quoted }), token("tslaon", { error: "HTTP 400: no route" })]),
        asset("nvidia", [token("nvdax", { error: "HTTP 400: no route" }), token("nvdaon", { error: "timeout" })]),
      ],
      ["3 token quotes failed", "Pool data unavailable: HTTP 503"],
    );
    const one = assetFromRecording(snap, "tesla");
    expect(one?.assets.map((a) => a.rwaId)).toEqual(["tesla"]);
    expect(one?.t).toBe(snap.t);
    expect(one?.warnings).toEqual(["Pool data unavailable: HTTP 503", "1 token quotes failed"]);
    expect(assetFromRecording(snap, "nvidia")?.warnings).toEqual(["Pool data unavailable: HTTP 503", "2 token quotes failed"]);
  });

  it("returns null when the recorder didn't try one of the asset's tokens, so the page builds live", () => {
    const snap = recording([asset("apple", [token("aaplx", { quote: quoted }), token("aapl")])]);
    expect(assetFromRecording(snap, "apple")).toBeNull();
  });

  it("counts a token without decimals as tried: no build can quote it", () => {
    const snap = recording([asset("gold", [token("paxg", { quote: quoted }), token("odd", { decimals: null })])]);
    expect(assetFromRecording(snap, "gold")?.assets[0].tokens).toHaveLength(2);
  });

  it("returns null for an asset the recording doesn't have", () => {
    expect(assetFromRecording(recording([]), "tesla")).toBeNull();
  });
});
