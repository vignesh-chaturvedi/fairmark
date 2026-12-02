/**
 * Executable prices from Jupiter's swap quote API.
 *
 * Pool "prices" from indexers are last-trade or lagged values, and they price
 * USDC slightly off $1. For a basis-point-accurate premium we ask Jupiter what
 * a real swap of a reference size would fill at, in both directions.
 */
import { fetchJson } from "./http";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function jupiterBase(): { base: string; headers: Record<string, string>; spacingMs: number } {
  const key = process.env.JUPITER_API_KEY?.trim();
  // JUPITER_SPACING_MS lets a background job (the recorder) leave rate-limit headroom for the web app.
  const spacing = Number(process.env.JUPITER_SPACING_MS) || 0;
  if (key) return { base: "https://api.jup.ag/swap/v1", headers: { "x-api-key": key }, spacingMs: spacing || 250 };
  return { base: "https://lite-api.jup.ag/swap/v1", headers: {}, spacingMs: spacing || 1_100 };
}

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  /** Minimum output after slippage; enforced onchain by the swap. */
  otherAmountThreshold: string;
  swapMode: "ExactIn" | "ExactOut" | string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: Array<{ swapInfo: { label: string; ammKey: string }; percent: number }>;
  /** Jupiter returns more fields; the whole object is passed back to /swap untouched. */
  [key: string]: unknown;
}

export async function getQuote(inputMint: string, outputMint: string, amountRaw: bigint, slippageBps = 50) {
  const { base, headers, spacingMs } = jupiterBase();
  const url =
    `${base}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}` +
    `&slippageBps=${slippageBps}&restrictIntermediateTokens=true`;
  return fetchJson<JupiterQuote>(url, { headers, spacingMs, retries: 2 });
}

export interface JupiterSwap {
  /** Base64 versioned transaction, unsigned. */
  swapTransaction: string;
  lastValidBlockHeight: number;
  prioritizationFeeLamports?: number;
  /** Jupiter simulates the transaction; a failure here means signing would be pointless. */
  simulationError?: { errorCode?: string; error?: string } | null;
}

/**
 * Build the swap transaction for a quote. Slippage stays exactly as quoted
 * (dynamicSlippage off), so the onchain minimum output is the one we checked.
 */
export async function buildSwapTransaction(quoteResponse: JupiterQuote, userPublicKey: string): Promise<JupiterSwap> {
  const { base, headers } = jupiterBase();
  return fetchJson<JupiterSwap>(`${base}/swap`, {
    method: "POST",
    headers,
    body: {
      quoteResponse,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      dynamicSlippage: false,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 500_000, priorityLevel: "high" } },
    },
    retries: 1,
  });
}

export interface TwoSidedQuote {
  sizeUsd: number;
  /** USDC paid per raw token when buying `sizeUsd` worth. */
  askPerRaw: number;
  /** USDC received per raw token when selling the same token amount back. */
  bidPerRaw: number;
  midPerRaw: number;
  spreadBps: number;
  route: string[];
}

/**
 * Buy `sizeUsd` of the token with USDC, then quote selling exactly the tokens
 * received. Both legs use raw (unscaled) amounts, so the result is per raw token.
 */
export async function getTwoSidedQuote(mint: string, decimals: number, sizeUsd: number): Promise<TwoSidedQuote> {
  const usdcIn = BigInt(Math.round(sizeUsd * 1e6));
  const buy = await getQuote(USDC_MINT, mint, usdcIn);
  const tokensRaw = BigInt(buy.outAmount);
  if (tokensRaw <= BigInt(0)) throw new Error(`Jupiter returned no output for ${mint}`);
  const sell = await getQuote(mint, USDC_MINT, tokensRaw);

  const tokens = Number(tokensRaw) / 10 ** decimals;
  const askPerRaw = sizeUsd / tokens;
  const bidPerRaw = Number(sell.outAmount) / 1e6 / tokens;
  const midPerRaw = (askPerRaw + bidPerRaw) / 2;
  return {
    sizeUsd,
    askPerRaw,
    bidPerRaw,
    midPerRaw,
    spreadBps: (askPerRaw / bidPerRaw - 1) * 10_000,
    route: [...new Set(buy.routePlan.map((r) => r.swapInfo.label))],
  };
}
