/**
 * Kamino Lend: loans (obligations) backed by tokenized stocks.
 * Uses Kamino's public API (no key): https://docs.kamino.com/build/api-reference
 */
import { fetchJson } from "./http";

const API = "https://api.kamino.finance";

/** Kamino markets that accept tokenized stocks as collateral (from GET /v2/kamino-market, Dec 2026). */
export const KAMINO_STOCK_MARKETS = [
  { id: "5wJeMrUYECGq41fxRESKALVcHnNX26TAWy4W98yULsua", name: "xStocks Market" },
  { id: "8BNUWRSibVasaAmhYpBCFpGgMisGKfVAf9ho3Cmf6vjr", name: "Sentora xStocks Market" },
  { id: "4iRHKGsTq3e4uut6e4PfyV9AEbNuXaMu9JaSP378p9qy", name: "Backpack Market" },
] as const;

export interface KaminoDeposit {
  reserve: string;
  tokenMint: string;
  tokenName: string;
  /** raw token units (not scaled by a Token-2022 multiplier) */
  tokenAmount: string;
  tokenValue: string;
  maxLtv: number;
  liquidationLtv: number;
  /** Kamino's oracle price per raw token; for stocks it holds the last close while US markets are shut */
  tokenPrice: number;
}

export interface KaminoBorrow {
  reserve: string;
  tokenMint: string;
  tokenName: string;
  tokenAmount: string;
  tokenValue: string;
  tokenPrice: number;
  borrowFactor: number;
}

export interface KaminoLoan {
  loanId: string;
  marketId: string;
  user: string;
  timestamp: number;
  loanInfo: {
    collateral: { deposits: KaminoDeposit[] };
    debt: { borrows: KaminoBorrow[] };
    currentLtv: number;
    maxLtv: number;
    liquidationLtv: number;
    closeFactor: number;
  };
}

/** Obligation addresses a wallet has in one market. */
export async function getUserObligationIds(market: string, wallet: string): Promise<string[]> {
  const rows = await fetchJson<Array<{ obligationAddress?: string }>>(
    `${API}/kamino-market/${market}/users/${wallet}/obligations?env=mainnet-beta`,
    { spacingMs: 150, retries: 2 },
  );
  return (Array.isArray(rows) ? rows : []).map((r) => r.obligationAddress).filter((x): x is string => !!x);
}

export async function getLoan(obligation: string): Promise<KaminoLoan> {
  return fetchJson<KaminoLoan>(`${API}/klend/loans/${obligation}?env=mainnet-beta`, { spacingMs: 150, retries: 2 });
}
