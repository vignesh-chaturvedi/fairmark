/**
 * Executable prices from Jupiter's swap quote API.
 *
 * Pool "prices" from indexers are last-trade or lagged values, and they price
 * USDC slightly off $1. For a basis-point-accurate premium we ask Jupiter what
 * a real swap of a reference size would fill at, in both directions.
 */
import { fetchJson, holdHost, HttpError, nextFreeAt } from "./http";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export interface JupiterLane {
  name: "keyed" | "lite";
  base: string;
  host: string;
  headers: Record<string, string>;
  spacingMs: number;
}

/** How long a lane that answered 429 is skipped, so requests go to the other one. */
const LANE_HOLD_MS = 15_000;

/**
 * Where Jupiter requests can go. Without a key: the keyless lite API. With one, also
 * api.jup.ag, whose free plan allows 1 request per second for the whole account (web
 * app and recorder together). Every request takes whichever lane is free first, so both
 * limits add up, and moves to the other lane if one is rate limited or down.
 * JUPITER_SPACING_MS / JUPITER_KEYED_SPACING_MS let a background job (the recorder)
 * leave headroom on each lane for the web app.
 */
export function jupiterLanes(env: Record<string, string | undefined> = process.env): JupiterLane[] {
  const lite: JupiterLane = {
    name: "lite",
    base: "https://lite-api.jup.ag/swap/v1",
    host: "lite-api.jup.ag",
    headers: {},
    spacingMs: Number(env.JUPITER_SPACING_MS) || 1_100,
  };
  const key = env.JUPITER_API_KEY?.trim();
  if (!key) return [lite];
  const keyed: JupiterLane = {
    name: "keyed",
    base: "https://api.jup.ag/swap/v1",
    host: "api.jup.ag",
    headers: { "x-api-key": key },
    spacingMs: Number(env.JUPITER_KEYED_SPACING_MS) || 1_100,
  };
  return [keyed, lite];
}

/** Errors another lane might not have. A 400 ("no route") would fail the same way everywhere. */
function laneFailure(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 429 || err.status >= 500 || [401, 403, 404, 410].includes(err.status);
  return true; // network error or timeout
}

async function jupiterFetch<T>(pathAndQuery: string, opts: { method?: "GET" | "POST"; body?: unknown; retries: number }): Promise<T> {
  // Earliest free lane first; Array.sort is stable, so a tie keeps the keyed lane first.
  const lanes = jupiterLanes().sort((a, b) => nextFreeAt(a.host) - nextFreeAt(b.host));
  for (let i = 0; ; i++) {
    const lane = lanes[i];
    const last = i === lanes.length - 1;
    try {
      return await fetchJson<T>(lane.base + pathAndQuery, {
        method: opts.method,
        body: opts.body,
        headers: lane.headers,
        spacingMs: lane.spacingMs,
        // Fail over at once; only the last lane waits out retries.
        retries: last ? opts.retries : 0,
      });
    } catch (err) {
      if (last || !laneFailure(err)) throw err;
      if (err instanceof HttpError && err.status === 429) holdHost(lane.host, LANE_HOLD_MS);
    }
  }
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
  const query =
    `/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}` +
    `&slippageBps=${slippageBps}&restrictIntermediateTokens=true`;
  return jupiterFetch<JupiterQuote>(query, { retries: 2 });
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
  return jupiterFetch<JupiterSwap>("/swap", {
    method: "POST",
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
