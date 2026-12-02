/**
 * Shadow health for loans backed by tokenized stocks.
 *
 * Lenders value stock collateral with oracle prices that hold the last close
 * while US markets are shut. Perps keep trading, so on a weekend (or overnight)
 * the price the stock will open at is already visible. Shadow health re-marks
 * each stock collateral at Fairmark's 24/7 fair value and recomputes the loan:
 * "what your health would be if the market opened at today's prices".
 *
 * Kamino's rule: a loan is liquidatable when its borrow-factor-adjusted debt
 * exceeds Σ(collateral value × that collateral's liquidation LTV).
 * Health = that limit ÷ debt; below 1 means liquidatable.
 */
import type { KaminoLoan } from "./kamino";

/** How to mark one stock collateral at fair value. */
export interface StockMark {
  rwaId: string;
  assetSymbol: string;
  /** fair value per share (or per troy ounce) */
  fairPerShare: number;
  /** raw token → shares: multiplier × units per reference */
  divisor: number;
}

export interface CollateralRow {
  mint: string;
  symbol: string;
  amount: number;
  liquidationLtv: number;
  oraclePerRaw: number;
  oracleValue: number;
  /** null for collateral we don't re-mark (crypto, stablecoins: their oracles run 24/7) */
  mark: StockMark | null;
  fairPerRaw: number | null;
  fairValue: number;
  /** fair vs the lender's oracle, in bps (negative: the oracle is stale-high) */
  gapBps: number | null;
  /** price per share at which this collateral alone would trigger liquidation (others at fair) */
  liquidationPerShare: number | null;
  /** how far that is below fair value, as a fraction (0.38 = 38% below) */
  liquidationDistance: number | null;
}

export type Verdict = "safe" | "watch" | "at-risk" | "liquidatable";

export interface ShadowHealth {
  debtValue: number;
  depositsOracle: number;
  depositsFair: number;
  limitOracle: number;
  limitFair: number;
  healthOracle: number | null;
  healthFair: number | null;
  ltvOracle: number | null;
  ltvFair: number | null;
  /**
   * Fraction all stock collateral can fall together from fair value before
   * liquidation. Null when the loan has no debt, no stock collateral, or other
   * collateral alone covers the debt (see `coveredWithoutStocks`).
   */
  stockDropToLiquidation: number | null;
  /** Non-stock collateral (crypto, stablecoins) alone keeps the loan healthy. */
  coveredWithoutStocks: boolean;
  collateral: CollateralRow[];
  verdict: Verdict;
}

export function verdictFor(health: number | null): Verdict {
  if (health == null) return "safe"; // no debt
  if (health < 1) return "liquidatable";
  if (health < 1.1) return "at-risk";
  if (health < 1.3) return "watch";
  return "safe";
}

export function shadowHealth(loan: KaminoLoan, marks: ReadonlyMap<string, StockMark>): ShadowHealth {
  const debtValue = loan.loanInfo.debt.borrows.reduce((s, b) => s + Number(b.tokenValue) * (b.borrowFactor || 1), 0);

  const rows: CollateralRow[] = loan.loanInfo.collateral.deposits.map((d) => {
    const amount = Number(d.tokenAmount);
    const oracleValue = Number(d.tokenValue);
    const mark = marks.get(d.tokenMint) ?? null;
    const fairPerRaw = mark ? mark.fairPerShare * mark.divisor : null;
    const fairValue = fairPerRaw != null ? amount * fairPerRaw : oracleValue;
    return {
      mint: d.tokenMint,
      symbol: d.tokenName,
      amount,
      liquidationLtv: d.liquidationLtv,
      oraclePerRaw: d.tokenPrice,
      oracleValue,
      mark,
      fairPerRaw,
      fairValue,
      gapBps: fairPerRaw != null && d.tokenPrice > 0 ? (fairPerRaw / d.tokenPrice - 1) * 10_000 : null,
      liquidationPerShare: null,
      liquidationDistance: null,
    };
  });

  const depositsOracle = rows.reduce((s, r) => s + r.oracleValue, 0);
  const depositsFair = rows.reduce((s, r) => s + r.fairValue, 0);
  const limitOracle = rows.reduce((s, r) => s + r.oracleValue * r.liquidationLtv, 0);
  const limitFair = rows.reduce((s, r) => s + r.fairValue * r.liquidationLtv, 0);

  // Per stock: the share price that alone would bring the limit down to the debt.
  for (const r of rows) {
    if (!r.mark || debtValue <= 0 || !(r.amount > 0) || !(r.liquidationLtv > 0)) continue;
    const others = limitFair - r.fairValue * r.liquidationLtv;
    const p = (debtValue - others) / (r.amount * r.mark.divisor * r.liquidationLtv);
    r.liquidationPerShare = p > 0 ? p : null;
    r.liquidationDistance = p > 0 ? 1 - p / r.mark.fairPerShare : null;
  }

  // All stocks falling together (crypto and stablecoin collateral held constant).
  const stockLimit = rows.filter((r) => r.mark).reduce((s, r) => s + r.fairValue * r.liquidationLtv, 0);
  const otherLimit = limitFair - stockLimit;
  const coveredWithoutStocks = debtValue > 0 && otherLimit >= debtValue;
  const stockDropToLiquidation =
    debtValue > 0 && stockLimit > 0 && !coveredWithoutStocks ? Math.max(0, 1 - (debtValue - otherLimit) / stockLimit) : null;

  const healthOracle = debtValue > 0 ? limitOracle / debtValue : null;
  const healthFair = debtValue > 0 ? limitFair / debtValue : null;
  return {
    debtValue,
    depositsOracle,
    depositsFair,
    limitOracle,
    limitFair,
    healthOracle,
    healthFair,
    ltvOracle: depositsOracle > 0 ? debtValue / depositsOracle : null,
    ltvFair: depositsFair > 0 ? debtValue / depositsFair : null,
    stockDropToLiquidation,
    coveredWithoutStocks,
    collateral: rows,
    verdict: verdictFor(healthFair),
  };
}
