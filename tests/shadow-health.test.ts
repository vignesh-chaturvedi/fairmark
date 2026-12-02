import { describe, expect, it } from "vitest";
import type { KaminoLoan } from "../src/lib/kamino";
import { shadowHealth, verdictFor, type StockMark } from "../src/lib/shadow-health";
import loanJson from "./fixtures/kamino-loan.json";

// A real Kamino xStocks-market loan (2 Dec 2026, pre-market, addresses anonymized):
// 8 collaterals (NVDAx, TSLAx, GOOGLx, CRCLx, AAPLx, SPYx, QQQx, cbBTC), ~$6,727 of USDC debt.
const loan = loanJson as unknown as KaminoLoan;
const deposits = loan.loanInfo.collateral.deposits;
const stocks = deposits.filter((d) => d.tokenName !== "cbBTC");

/** Marks every stock at the lender's oracle price times `factor` (divisor 1: prices are already per raw token). */
const marksAt = (factor: number, override: Record<string, number> = {}) =>
  new Map<string, StockMark>(
    stocks.map((d) => [
      d.tokenMint,
      { rwaId: d.tokenName, assetSymbol: d.tokenName, divisor: 1, fairPerShare: override[d.tokenName] ?? d.tokenPrice * factor },
    ]),
  );

describe("shadowHealth", () => {
  it("reproduces Kamino's own LTV and liquidation limit when fair = oracle", () => {
    const s = shadowHealth(loan, marksAt(1));
    expect(s.ltvOracle!).toBeCloseTo(loan.loanInfo.currentLtv, 4);
    expect(s.limitOracle / s.depositsOracle).toBeCloseTo(loan.loanInfo.liquidationLtv, 4);
    expect(s.healthFair!).toBeCloseTo(s.healthOracle!, 10);
    expect(s.healthOracle!).toBeCloseTo(1.706, 2);
    expect(s.verdict).toBe("safe");
  });

  it("re-marks only stock collateral; crypto keeps its 24/7 oracle", () => {
    const s = shadowHealth(loan, marksAt(0.9));
    const btc = s.collateral.find((c) => c.symbol === "cbBTC")!;
    expect(btc.mark).toBeNull();
    expect(btc.fairValue).toBe(btc.oracleValue);
    const nvda = s.collateral.find((c) => c.symbol === "NVDAx")!;
    expect(nvda.gapBps!).toBeCloseTo(-1000, 6);
    expect(s.healthFair!).toBeLessThan(s.healthOracle!);
  });

  it("knows when crypto collateral alone covers the debt", () => {
    // ~0.206 cbBTC × $59.9k × 0.8 ≈ $9.9k of borrowing power vs ~$6.7k of debt.
    const s = shadowHealth(loan, marksAt(1));
    expect(s.coveredWithoutStocks).toBe(true);
    expect(s.stockDropToLiquidation).toBeNull();
    expect(s.collateral.every((c) => c.liquidationPerShare == null)).toBe(true);
  });
});

describe("shadowHealth on a stock-only loan", () => {
  // Same loan without the cbBTC, with the debt scaled to a realistic 45% LTV:
  // now the stocks carry all the risk.
  const stockValue = stocks.reduce((s, d) => s + Number(d.tokenValue), 0);
  const scale = (0.45 * stockValue) / loan.loanInfo.debt.borrows.reduce((s, b) => s + Number(b.tokenValue), 0);
  const stockOnly: KaminoLoan = {
    ...loan,
    loanInfo: {
      ...loan.loanInfo,
      collateral: { deposits: stocks },
      debt: {
        borrows: loan.loanInfo.debt.borrows.map((b) => ({
          ...b,
          tokenAmount: String(Number(b.tokenAmount) * scale),
          tokenValue: String(Number(b.tokenValue) * scale),
        })),
      },
    },
  };

  it("puts each stock's liquidation price exactly where health hits 1", () => {
    const base = shadowHealth(stockOnly, marksAt(1));
    expect(base.coveredWithoutStocks).toBe(false);
    const nvda = base.collateral.find((c) => c.symbol === "NVDAx")!;
    expect(nvda.liquidationPerShare).not.toBeNull();
    const at = shadowHealth(stockOnly, marksAt(1, { NVDAx: nvda.liquidationPerShare! }));
    expect(at.healthFair!).toBeCloseTo(1, 8);
  });

  it("finds the uniform stock drop that triggers liquidation", () => {
    const base = shadowHealth(stockOnly, marksAt(1));
    const d = base.stockDropToLiquidation!;
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(1);
    const at = shadowHealth(stockOnly, marksAt(1 - d));
    expect(at.healthFair!).toBeCloseTo(1, 8);
  });

  it("flags a loan that would be liquidated if the market opened at fair value", () => {
    const base = shadowHealth(stockOnly, marksAt(1));
    const s = shadowHealth(stockOnly, marksAt(1 - base.stockDropToLiquidation! - 0.02));
    expect(s.healthOracle!).toBeGreaterThan(1); // the lender still thinks it's fine
    expect(s.verdict).toBe("liquidatable"); // but at fair value it isn't
  });
});

describe("verdictFor", () => {
  it("maps health to a plain-language verdict", () => {
    expect(verdictFor(null)).toBe("safe");
    expect(verdictFor(2)).toBe("safe");
    expect(verdictFor(1.2)).toBe("watch");
    expect(verdictFor(1.05)).toBe("at-risk");
    expect(verdictFor(0.97)).toBe("liquidatable");
  });
});
