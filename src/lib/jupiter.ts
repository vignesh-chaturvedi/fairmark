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
  if (key) return { base: "https://api.jup.ag/swap/v1", headers: { "x-api-key": key }, spacingMs: 250 };
  return { base: "https://lite-api.jup.ag/swap/v1", headers: {}, spacingMs: 1_100 };
}

export interface JupiterQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct: string;
  routePlan: Array<{ swapInfo: { label: string; ammKey: string }; percent: number }>;
}

export async function getQuote(inputMint: string, outputMint: string, amountRaw: bigint, slippageBps = 50) {
  const { base, headers, spacingMs } = jupiterBase();
  const url = `${base}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}&slippageBps=${slippageBps}`;
  return fetchJson<JupiterQuote>(url, { headers, spacingMs, retries: 2 });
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
