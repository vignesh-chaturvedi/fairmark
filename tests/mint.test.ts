import { describe, expect, it } from "vitest";
import { parseMintFacts } from "../src/lib/solana/mint";

// Shape and values as returned by getMultipleAccounts(jsonParsed) for SPYx on 1 Dec 2026.
const spyxAccount = {
  owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  data: {
    parsed: {
      type: "mint",
      info: {
        decimals: 8,
        extensions: [
          { extension: "metadataPointer", state: {} },
          { extension: "permanentDelegate", state: { delegate: "DelegateAuthority11111111111111111111111111" } },
          { extension: "defaultAccountState", state: { accountState: "initialized" } },
          {
            extension: "scaledUiAmountConfig",
            state: {
              authority: "S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS",
              multiplier: "1.0057321559499792",
              newMultiplier: "1.007474126658766",
              newMultiplierEffectiveTimestamp: 1793454300, // 2026-10-31T13:45:00Z
            },
          },
          { extension: "pausableConfig", state: { authority: "x", paused: false } },
          { extension: "transferHook", state: { authority: "y", programId: "HookProgram1111111111111111111111111111111" } },
          { extension: "tokenMetadata", state: { name: "SP500 xStock", symbol: "SPYx" } },
        ],
      },
    },
  },
};

describe("parseMintFacts", () => {
  it("uses the new multiplier once its effective time has passed", () => {
    const f = parseMintFacts("SPYx", spyxAccount, Date.parse("2026-12-01T00:00:00Z") / 1000);
    expect(f.program).toBe("token-2022");
    expect(f.decimals).toBe(8);
    expect(f.multiplier).toBeCloseTo(1.007474126658766, 12);
    expect(f.pendingMultiplier).toBeNull();
    expect(f.lastMultiplierChange?.from).toBeCloseTo(1.0057321559499792, 12);
    expect(f.paused).toBe(false);
    expect(f.permanentDelegate).toBe("DelegateAuthority11111111111111111111111111");
    expect(f.transferHookProgram).toBe("HookProgram1111111111111111111111111111111");
    expect(f.symbol).toBe("SPYx");
  });

  it("reports a scheduled change before it takes effect", () => {
    const f = parseMintFacts("SPYx", spyxAccount, Date.parse("2026-10-30T00:00:00Z") / 1000);
    expect(f.multiplier).toBeCloseTo(1.0057321559499792, 12);
    expect(f.pendingMultiplier?.to).toBeCloseTo(1.007474126658766, 12);
    expect(f.pendingMultiplier?.change).toBeCloseTo(1.007474126658766 / 1.0057321559499792 - 1, 12);
  });

  it("treats a missing account as multiplier 1 with unknown facts", () => {
    const f = parseMintFacts("nope", null, 0);
    expect(f.multiplier).toBe(1);
    expect(f.program).toBe("unknown");
    expect(f.paused).toBeNull();
  });

  it("handles legacy SPL mints without extensions", () => {
    const f = parseMintFacts("usdc", { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", data: { parsed: { info: { decimals: 6 } } } }, 0);
    expect(f.program).toBe("spl-token");
    expect(f.hasScaledUiAmount).toBe(false);
    expect(f.multiplier).toBe(1);
  });
});
