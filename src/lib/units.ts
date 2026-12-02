/**
 * What one token is worth in units of the reference price, before we compare.
 *
 * - xStocks, Backpack Securities and Ondo: one share per UI token; the
 *   Token-2022 multiplier carries dividends and splits (close to 1x).
 * - Pre-IPO issuers (PreStocks, Tessera) use the same multiplier field for
 *   issuer-specific share ratios (e.g. 1.49x, 5x, 10x), and their perps quote a
 *   different unit, so we show prices but no premium.
 * - Gold: fair value is per troy ounce; most tokens are one ounce, some are grams.
 */

export interface UnitInfo {
  comparable: boolean;
  /** How many reference units one UI token represents (gram token vs ounce reference = 1/31.1034768). */
  unitsPerReference: number;
  note: string | null;
}

export const VERIFIED_STOCK_ISSUERS = new Set(["xstocks-ecosystem", "backpack-securities-ecosystem", "ondo-tokenized-assets"]);

const GRAMS_PER_TROY_OUNCE = 31.1034768;

/** Per-mint unit overrides, each checked against live prices before adding. */
export const TOKEN_UNITS: Record<string, { unitsPerReference: number; note: string }> = {
  // VNX Gold: 1 VNXAU = 1 gram (live price / XAU perps = 0.03219 on 2 Dec 2026).
  "9TPL8droGJ7jThsq4momaoz6uhTcvX2SeMqipoPmNa8R": {
    unitsPerReference: 1 / GRAMS_PER_TROY_OUNCE,
    note: "1 VNXAU = 1 gram; compared per troy ounce",
  },
};

/** A comparable token this far from fair value is far more likely a unit mismatch than a real price. */
export const SUSPECT_PREMIUM_BPS = 1_000;

export function unitInfo(
  asset: { rwaId: string; assetType: string },
  token: { mint: string; issuerId: string },
): UnitInfo {
  const override = TOKEN_UNITS[token.mint];
  if (override) return { comparable: true, unitsPerReference: override.unitsPerReference, note: override.note };

  if (asset.rwaId.endsWith("-pre-ipo")) {
    return {
      comparable: false,
      unitsPerReference: 1,
      note: "Pre-IPO token: issuer-specific share ratio, no verified reference unit",
    };
  }
  if (asset.assetType === "commodity" || VERIFIED_STOCK_ISSUERS.has(token.issuerId)) {
    return { comparable: true, unitsPerReference: 1, note: null };
  }
  return { comparable: true, unitsPerReference: 1, note: "Issuer units not independently verified" };
}
