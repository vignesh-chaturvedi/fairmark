import "server-only";
import { GUARD_CUSHION_BPS, guardSlippageBps, limitPerShare, LIMITS, pricePerShare, withinLimit, worstPerShare } from "../buy-guard";
import { getDerivativesForRwas } from "../coingecko";
import { fairValueNow, toVenueQuotes, type FairMethod } from "../fair-value";
import { buildSwapTransaction, getQuote, USDC_MINT, type JupiterQuote } from "../jupiter";
import { getLivePerps } from "../live-perps";
import { classifySession, sessionLabel, type Session } from "../market-hours";
import { getMintFacts } from "../solana/mint";
import { getSolBalance, getTokenBalance, isAddress } from "../solana/rpc";
import { unitInfo } from "../units";
import { findAsset, loadUniverse, type UniverseAsset } from "../universe";

const USDC_DECIMALS = 6;
const MAX_TOKENS_TO_QUOTE = 3;

export interface FairNow {
  value: number;
  method: FairMethod;
  venuesUsed: number;
  bandBps: number | null;
  session: Session;
  sessionLabel: string;
  /** The moment the value reflects (ISO). */
  asOf: string;
  /** When CoinGecko's tickers behind it were taken (ISO). */
  dataAt: string | null;
  /** Venues whose live prices rolled CoinGecko's consensus forward to now (0: not rolled forward). */
  liveVenues: number;
  /** Age of CoinGecko's tickers at quote time, in seconds. */
  dataAgeSec: number | null;
}

export interface BuyCandidate {
  mint: string;
  symbol: string;
  issuerName: string;
  askPerShare: number;
  premiumBps: number;
  priceImpactPct: number;
  route: string[];
}

export interface BuyQuoteResult {
  ok: boolean;
  reason?: string;
  asset: { rwaId: string; symbol: string; name: string } | null;
  usd: number;
  maxPremiumBps: number;
  fair: FairNow | null;
  candidates: BuyCandidate[];
  skipped: string[];
  best: (BuyCandidate & { tokensOut: number; minTokensOut: number }) | null;
  guard: { slippageBps: number; limitPerShare: number; worstPerShare: number } | null;
  quoteResponse: JupiterQuote | null;
  wallet: { usdc: number; sol: number } | null;
}

export interface BuyInput {
  rwaId: string;
  usd: number;
  maxPremiumBps: number;
  owner?: string;
}

/** Validate a request body; returns an error message instead of throwing. */
export function parseBuyInput(body: unknown): BuyInput | string {
  if (!body || typeof body !== "object") return "Expected a JSON object.";
  const b = body as Record<string, unknown>;
  const rwaId = typeof b.rwaId === "string" ? b.rwaId : "";
  const usd = Number(b.usd);
  const maxPremiumBps = Number(b.maxPremiumBps);
  if (!rwaId) return "Missing rwaId.";
  if (!(usd >= LIMITS.minUsd && usd <= LIMITS.maxUsd)) return `Amount must be between $${LIMITS.minUsd} and $${LIMITS.maxUsd.toLocaleString("en-US")}.`;
  if (!(maxPremiumBps >= LIMITS.minPremiumBps && maxPremiumBps <= LIMITS.maxPremiumBps))
    return `Limit must be between ${LIMITS.minPremiumBps} and ${LIMITS.maxPremiumBps} bps.`;
  if (b.owner !== undefined && b.owner !== null && !isAddress(b.owner)) return "Invalid wallet address.";
  return { rwaId, usd, maxPremiumBps, owner: typeof b.owner === "string" ? b.owner : undefined };
}

/** Fair value right now: CoinGecko's derivatives consensus, rolled forward with live venue prices. */
async function fairNow(asset: UniverseAsset): Promise<FairNow | null> {
  const now = new Date();
  const session = classifySession(now);
  const [tickers, live] = await Promise.all([getDerivativesForRwas([asset.rwaId]), getLivePerps()]);
  const fv = fairValueNow(toVenueQuotes(tickers), live, Math.floor(now.getTime() / 1000));
  if (fv.value == null) return null;
  const iso = (sec: number | null) => (sec == null ? null : new Date(sec * 1000).toISOString());
  return {
    value: fv.value,
    method: fv.method,
    venuesUsed: fv.venuesUsed,
    bandBps: fv.bandBps,
    session,
    sessionLabel: sessionLabel(session),
    asOf: iso(fv.asOf) ?? now.toISOString(),
    dataAt: iso(fv.dataAt),
    liveVenues: fv.live?.venues.length ?? 0,
    dataAgeSec: fv.dataAt == null ? null : Math.max(0, Math.round(now.getTime() / 1000 - fv.dataAt)),
  };
}

interface TokenTerms {
  mint: string;
  symbol: string;
  issuerName: string;
  decimals: number;
  /** multiplier × units per reference: raw token price / divisor = price per share */
  divisor: number;
}

/** Tokens we can price against fair value, with live onchain multipliers. Paused tokens are left out. */
async function buyableTokens(asset: UniverseAsset): Promise<{ tokens: TokenTerms[]; skipped: string[] }> {
  const candidates = asset.tokens
    .filter((t) => unitInfo(asset, t).comparable)
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd)
    .slice(0, MAX_TOKENS_TO_QUOTE);
  const facts = await getMintFacts(candidates.map((t) => t.mint));
  const tokens: TokenTerms[] = [];
  const skipped: string[] = [];
  for (const t of candidates) {
    const f = facts.get(t.mint);
    if (f?.paused) {
      skipped.push(`${t.symbol}: transfers are paused by the issuer`);
      continue;
    }
    const decimals = f?.decimals ?? t.decimals;
    if (decimals == null) continue;
    tokens.push({
      mint: t.mint,
      symbol: f?.symbol || t.symbol.toUpperCase(),
      issuerName: t.issuerName,
      decimals,
      divisor: (f?.multiplier ?? 1) * unitInfo(asset, t).unitsPerReference,
    });
  }
  return { tokens, skipped };
}

async function walletBalances(owner: string): Promise<{ usdc: number; sol: number } | null> {
  try {
    const [usdc, sol] = await Promise.all([getTokenBalance(owner, USDC_MINT), getSolBalance(owner)]);
    return { usdc, sol };
  } catch {
    return null;
  }
}

const premium = (price: number, fair: number) => (price / fair - 1) * 10_000;
const bpsText = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(1)} bps`;

/** Find the cheapest Solana token for the asset and a quote whose worst fill is fair + limit. */
export async function quoteBuy(input: BuyInput): Promise<BuyQuoteResult> {
  const asset = findAsset(loadUniverse(), input.rwaId);
  const result: BuyQuoteResult = {
    ok: false,
    asset: asset ? { rwaId: asset.rwaId, symbol: asset.symbol, name: asset.name } : null,
    usd: input.usd,
    maxPremiumBps: input.maxPremiumBps,
    fair: null,
    candidates: [],
    skipped: [],
    best: null,
    guard: null,
    quoteResponse: null,
    wallet: null,
  };
  if (!asset) return { ...result, reason: "Unknown asset." };

  const [fair, terms, wallet] = await Promise.all([
    fairNow(asset),
    buyableTokens(asset),
    input.owner ? walletBalances(input.owner) : Promise.resolve(null),
  ]);
  result.fair = fair;
  result.skipped = terms.skipped;
  result.wallet = wallet;
  if (!fair) return { ...result, reason: `No live perpetual market for ${asset.symbol}, so there is no fair value to buy at.` };
  if (terms.tokens.length === 0) return { ...result, reason: `No Solana token for ${asset.symbol} can be compared with fair value right now.` };

  const usdcRaw = BigInt(Math.round(input.usd * 10 ** USDC_DECIMALS));
  const quoted: Array<{ t: TokenTerms; q: JupiterQuote; ask: number }> = [];
  for (const t of terms.tokens) {
    try {
      const q = await getQuote(USDC_MINT, t.mint, usdcRaw, 50);
      quoted.push({ t, q, ask: pricePerShare(input.usd, q.outAmount, t.decimals, t.divisor) });
    } catch (err) {
      result.skipped.push(`${t.symbol}: no route (${(err as Error).message.slice(0, 80)})`);
    }
  }
  result.candidates = quoted
    .map(({ t, q, ask }) => ({
      mint: t.mint,
      symbol: t.symbol,
      issuerName: t.issuerName,
      askPerShare: ask,
      premiumBps: premium(ask, fair.value),
      priceImpactPct: Number(q.priceImpactPct) * 100,
      route: [...new Set(q.routePlan.map((r) => r.swapInfo.label))],
    }))
    .sort((a, b) => a.askPerShare - b.askPerShare);
  if (quoted.length === 0) return { ...result, reason: "Jupiter found no route to any Solana token for this asset." };

  const cheapest = quoted.reduce((a, b) => (b.ask < a.ask ? b : a));
  let slippage = guardSlippageBps(cheapest.ask, fair.value, input.maxPremiumBps, GUARD_CUSHION_BPS);
  if (slippage == null) {
    return {
      ...result,
      reason: `The best price on Solana is ${bpsText(premium(cheapest.ask, fair.value))} vs fair value, above your ${input.maxPremiumBps} bps limit.`,
    };
  }

  // Re-quote with the guard slippage so the onchain minimum output enforces the limit.
  for (let attempt = 0; attempt < 3 && slippage != null; attempt++) {
    const q = await getQuote(USDC_MINT, cheapest.t.mint, usdcRaw, slippage);
    const ask = pricePerShare(input.usd, q.outAmount, cheapest.t.decimals, cheapest.t.divisor);
    const worst = worstPerShare(q, USDC_DECIMALS, cheapest.t.decimals, cheapest.t.divisor);
    if (withinLimit(worst, fair.value, input.maxPremiumBps)) {
      const c = result.candidates.find((x) => x.mint === cheapest.t.mint)!;
      return {
        ...result,
        ok: true,
        best: {
          ...c,
          askPerShare: ask,
          premiumBps: premium(ask, fair.value),
          tokensOut: Number(q.outAmount) / 10 ** cheapest.t.decimals,
          minTokensOut: Number(q.otherAmountThreshold) / 10 ** cheapest.t.decimals,
        },
        guard: { slippageBps: q.slippageBps, limitPerShare: limitPerShare(fair.value, input.maxPremiumBps), worstPerShare: worst },
        quoteResponse: q,
      };
    }
    slippage = guardSlippageBps(ask, fair.value, input.maxPremiumBps, GUARD_CUSHION_BPS);
  }
  return { ...result, reason: "The price moved above your limit while quoting. Get a new price or raise the limit." };
}

export interface BuildInput {
  rwaId: string;
  maxPremiumBps: number;
  owner: string;
  quoteResponse: JupiterQuote;
}

export function parseBuildInput(body: unknown): BuildInput | string {
  if (!body || typeof body !== "object") return "Expected a JSON object.";
  const b = body as Record<string, unknown>;
  const q = b.quoteResponse as JupiterQuote | undefined;
  if (typeof b.rwaId !== "string") return "Missing rwaId.";
  if (!isAddress(b.owner)) return "Connect a wallet first.";
  const maxPremiumBps = Number(b.maxPremiumBps);
  if (!(maxPremiumBps >= LIMITS.minPremiumBps && maxPremiumBps <= LIMITS.maxPremiumBps)) return "Invalid limit.";
  if (!q || typeof q !== "object" || q.inputMint !== USDC_MINT || q.swapMode !== "ExactIn") return "Invalid quote.";
  if (!(Number(q.inAmount) > 0 && Number(q.inAmount) <= LIMITS.maxUsd * 10 ** USDC_DECIMALS)) return "Invalid amount.";
  return { rwaId: b.rwaId, maxPremiumBps, owner: b.owner, quoteResponse: q };
}

export type BuildResult =
  | { ok: true; transaction: string; lastValidBlockHeight: number; fair: number; worstPerShare: number; limitPerShare: number }
  | { ok: false; reason: string };

/**
 * Re-check the quote against fair value *now*, then build the unsigned
 * transaction. The quote's minimum output is what the swap enforces onchain,
 * so if this check passes, no fill can be worse than fair + limit.
 */
export async function buildBuy(input: BuildInput): Promise<BuildResult> {
  const asset = findAsset(loadUniverse(), input.rwaId);
  if (!asset) return { ok: false, reason: "Unknown asset." };
  const [fair, terms] = await Promise.all([fairNow(asset), buyableTokens(asset)]);
  if (!fair) return { ok: false, reason: "Fair value is unavailable right now." };
  const t = terms.tokens.find((x) => x.mint === input.quoteResponse.outputMint);
  if (!t) return { ok: false, reason: "This token can't be bought at fair right now (paused or not comparable)." };

  const worst = worstPerShare(input.quoteResponse, USDC_DECIMALS, t.decimals, t.divisor);
  if (!withinLimit(worst, fair.value, input.maxPremiumBps)) {
    return {
      ok: false,
      reason: `This quote could fill at ${bpsText(premium(worst, fair.value))} vs fair value now, above your ${input.maxPremiumBps} bps limit. Get a new price.`,
    };
  }

  const swap = await buildSwapTransaction(input.quoteResponse, input.owner);
  if (swap.simulationError) return { ok: false, reason: friendlySimulationError(swap.simulationError) };
  return {
    ok: true,
    transaction: swap.swapTransaction,
    lastValidBlockHeight: swap.lastValidBlockHeight,
    fair: fair.value,
    worstPerShare: worst,
    limitPerShare: limitPerShare(fair.value, input.maxPremiumBps),
  };
}

function friendlySimulationError(e: { errorCode?: string; error?: string }): string {
  const msg = e.error ?? e.errorCode ?? "unknown error";
  if (/prior credit|insufficient lamports|may not be used to pay transaction fees/i.test(msg)) return "This wallet needs a little SOL to pay the network fee.";
  if (/insufficient funds/i.test(msg)) return "Not enough USDC in this wallet for this amount.";
  if (/slippage|0x1771/i.test(msg)) return "The price moved past your limit, so the swap would fail. Get a new price.";
  return `Jupiter's pre-check of the transaction failed: ${msg}`;
}
