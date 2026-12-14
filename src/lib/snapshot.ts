/**
 * One consistent picture of the tokenized-stock market on Solana:
 * fair value per share (CoinGecko perps), every Solana token per asset with
 * its onchain multiplier and executable price (Jupiter), and its pools.
 */
import {
  getDerivativesForRwas,
  getPoolsMulti,
  getSimplePrice,
  stripNetwork,
  type DerivativeTicker,
  type OnchainPool,
} from "./coingecko";
import { coingeckoConfig, USD_STABLE_MINTS, WSOL_MINT } from "./config";
import { fairValueNow, toVenueQuotes, type FairValue, type LivePerps } from "./fair-value";
import { getTwoSidedQuote, type TwoSidedQuote } from "./jupiter";
import { getLivePerps } from "./live-perps";
import { classifySession, nextRegularOpen, sessionLabel, type Session } from "./market-hours";
import { getMintFacts, type MintFacts } from "./solana/mint";
import { SUSPECT_PREMIUM_BPS, unitInfo, type UnitInfo } from "./units";
import type { Universe, UniverseAsset, UniverseToken } from "./universe";

export interface PoolSnapshot {
  address: string;
  name: string;
  dex: string;
  counter: "USD" | "SOL" | "other";
  reserveUsd: number;
  volume24hUsd: number | null;
  /** No trades in the last 24h: the last-trade price is too old to compare. */
  stale: boolean;
  /** Last trade price per raw token in USD (stablecoins at $1). Indicative only. */
  lastTradePerRaw: number | null;
  lastTradePerShare: number | null;
  lastTradePremiumBps: number | null;
}

export interface SideValues {
  ask: number;
  bid: number;
  mid: number;
}

export interface TokenSnapshot {
  mint: string;
  symbol: string;
  name: string;
  issuerId: string;
  issuerName: string;
  decimals: number | null;
  liquidityUsd: number;
  facts: MintFacts | null;
  /** Executable quote per raw token, from Jupiter. */
  quote: TwoSidedQuote | null;
  /** How the token relates to the reference unit (share, troy ounce...). */
  units: UnitInfo;
  /** Executable prices per reference unit (quote / multiplier / units per reference). */
  perShare: SideValues | null;
  /** Premium of perShare over fair value, in basis points. Null when units aren't comparable. */
  premiumBps: SideValues | null;
  /** Premium so large it almost certainly means a unit mismatch; excluded from rankings. */
  suspect: boolean;
  pools: PoolSnapshot[];
  error?: string;
}

export interface AssetSnapshot {
  rwaId: string;
  symbol: string;
  name: string;
  assetType: string;
  image: string | null;
  liquidityUsd: number;
  fair: FairValue;
  tokens: TokenSnapshot[];
  /** Cheapest token to buy right now (lowest ask premium among quoted tokens). */
  bestBuy: { mint: string; symbol: string; issuerName: string; askPremiumBps: number } | null;
}

export interface Snapshot {
  t: string;
  session: Session;
  sessionLabel: string;
  nextRegularOpen: string;
  dataAccess: string;
  quoteSizeUsd: number;
  assets: AssetSnapshot[];
  warnings: string[];
}

export interface SnapshotOptions {
  now?: Date;
  /** Only these assets (default: all). */
  rwaIds?: string[];
  /** Fetch Jupiter quotes (slow on the free tier: ~2 calls per token). */
  withQuotes?: boolean;
  quoteSizeUsd?: number;
  /** Cap on quoted tokens, highest liquidity first. */
  maxQuotedTokens?: number;
  /** Skip per-pool data. */
  withPools?: boolean;
}

export async function buildSnapshot(universe: Universe, opts: SnapshotOptions = {}): Promise<Snapshot> {
  const now = opts.now ?? new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const quoteSizeUsd = opts.quoteSizeUsd ?? 1_000;
  const warnings: string[] = [];
  const session = classifySession(now);

  const assets: UniverseAsset[] = opts.rwaIds
    ? universe.assets.filter((a) => opts.rwaIds!.includes(a.rwaId))
    : universe.assets;
  const allTokens = assets.flatMap((a) => a.tokens);

  // Perps for every asset that has them: our fair-value source.
  let tickers: DerivativeTicker[] = [];
  try {
    tickers = await getDerivativesForRwas(assets.filter((a) => a.hasPerps).map((a) => a.rwaId));
  } catch (err) {
    warnings.push(`Derivatives unavailable: ${(err as Error).message}`);
  }
  const tickersByRwa = groupBy(tickers, (t) => t.rwa_id ?? "");

  // Mint facts straight from Solana.
  let facts = new Map<string, MintFacts>();
  try {
    facts = await getMintFacts(allTokens.map((t) => t.mint), now);
  } catch (err) {
    warnings.push(`Solana RPC unavailable: ${(err as Error).message}`);
  }

  // Pools (indicative last-trade prices, liquidity, volume).
  const poolLive = new Map<string, OnchainPool>();
  let solUsd: number | null = null;
  if (opts.withPools !== false) {
    try {
      const addrs = [...new Set(allTokens.flatMap((t) => t.pools.map((p) => p.address)))];
      for (const p of await getPoolsMulti("solana", addrs)) poolLive.set(p.attributes.address, p);
    } catch (err) {
      warnings.push(`Pool data unavailable: ${(err as Error).message}`);
    }
    try {
      solUsd = (await getSimplePrice(["solana"])).solana?.usd ?? null;
    } catch (err) {
      warnings.push(`SOL price unavailable: ${(err as Error).message}`);
    }
  }

  // Executable quotes from Jupiter: tokens that can carry a premium first, then by liquidity.
  const quotes = new Map<string, TwoSidedQuote>();
  const quoteErrors = new Map<string, string>();
  if (opts.withQuotes) {
    const comparable = new Set(assets.flatMap((a) => a.tokens.filter((t) => unitInfo(a, t).comparable).map((t) => t.mint)));
    const toQuote = [...allTokens]
      .sort((a, b) => Number(comparable.has(b.mint)) - Number(comparable.has(a.mint)) || b.liquidityUsd - a.liquidityUsd)
      .slice(0, opts.maxQuotedTokens ?? 40);
    for (const tok of toQuote) {
      const decimals = facts.get(tok.mint)?.decimals ?? tok.decimals;
      if (decimals == null) continue;
      try {
        quotes.set(tok.mint, await getTwoSidedQuote(tok.mint, decimals, quoteSizeUsd));
      } catch (err) {
        quoteErrors.set(tok.mint, (err as Error).message.slice(0, 160));
      }
    }
    if (quoteErrors.size) warnings.push(`${quoteErrors.size} token quotes failed`);
  }

  // CoinGecko's tickers are ~11 minutes old: roll each consensus forward with live
  // venue prices, fetched after the quotes so fair value matches their moment.
  const live: LivePerps = tickers.length ? await getLivePerps() : new Map();

  const out: AssetSnapshot[] = assets.map((asset) => {
    const fair = fairValueNow(toVenueQuotes(tickersByRwa.get(asset.rwaId) ?? []), live, nowSec);
    const tokens = asset.tokens.map((tok) =>
      tokenSnapshot({
        tok,
        fairValue: fair.value,
        facts: facts.get(tok.mint) ?? null,
        quote: quotes.get(tok.mint) ?? null,
        units: unitInfo(asset, tok),
        poolLive,
        solUsd,
        error: quoteErrors.get(tok.mint),
      }),
    );
    const quoted = tokens.filter((t) => t.premiumBps && !t.suspect);
    const best = quoted.sort((a, b) => a.premiumBps!.ask - b.premiumBps!.ask)[0];
    return {
      rwaId: asset.rwaId,
      symbol: asset.symbol,
      name: asset.name,
      assetType: asset.assetType,
      image: asset.image,
      liquidityUsd: asset.liquidityUsd,
      fair,
      tokens,
      bestBuy: best
        ? { mint: best.mint, symbol: best.symbol, issuerName: best.issuerName, askPremiumBps: best.premiumBps!.ask }
        : null,
    };
  });

  return {
    t: now.toISOString(),
    session,
    sessionLabel: sessionLabel(session),
    nextRegularOpen: nextRegularOpen(now).toISOString(),
    dataAccess: coingeckoConfig().plan,
    quoteSizeUsd,
    assets: out,
    warnings,
  };
}

/**
 * One asset out of a full recorded snapshot, or null when the recording left any of its
 * tokens unpriced (so a page built from it would miss quotes a live build would show).
 * Fair value and quotes stay from the same moment, so premiums match the board's.
 */
export function assetFromRecording(snap: Snapshot, rwaId: string): Snapshot | null {
  const asset = snap.assets.find((a) => a.rwaId === rwaId);
  if (!asset) return null;
  // Tried means quoted or failed; a token without decimals can't be quoted by any build.
  if (!asset.tokens.every((t) => t.quote || t.error || t.decimals == null)) return null;
  const failed = asset.tokens.filter((t) => t.error).length;
  const warnings = snap.warnings.filter((w) => !/token quotes failed/.test(w));
  if (failed) warnings.push(`${failed} token quotes failed`);
  return { ...snap, assets: [asset], warnings };
}

export interface TokenSnapshotInput {
  tok: UniverseToken;
  fairValue: number | null;
  facts: MintFacts | null;
  quote: TwoSidedQuote | null;
  units: UnitInfo;
  poolLive: Map<string, OnchainPool>;
  solUsd: number | null;
  error?: string;
}

export function tokenSnapshot({ tok, fairValue, facts, quote, units, poolLive, solUsd, error }: TokenSnapshotInput): TokenSnapshot {
  // Raw token -> UI token (multiplier) -> reference unit (share, ounce...).
  const divisor = (facts?.multiplier ?? 1) * units.unitsPerReference;
  const compare = units.comparable && fairValue ? fairValue : null;
  const perShare = quote
    ? { ask: quote.askPerRaw / divisor, bid: quote.bidPerRaw / divisor, mid: quote.midPerRaw / divisor }
    : null;
  const premiumBps =
    perShare && compare
      ? {
          ask: premium(perShare.ask, compare),
          bid: premium(perShare.bid, compare),
          mid: premium(perShare.mid, compare),
        }
      : null;
  const suspect = premiumBps != null && Math.abs(premiumBps.mid) > SUSPECT_PREMIUM_BPS;

  const pools: PoolSnapshot[] = tok.pools.map((p) => {
    const live = poolLive.get(p.address);
    const counterMint = p.baseMint === tok.mint ? p.quoteMint : p.baseMint;
    const counter: PoolSnapshot["counter"] =
      counterMint in USD_STABLE_MINTS ? "USD" : counterMint === WSOL_MINT ? "SOL" : "other";
    const counterUsd = counter === "USD" ? 1 : counter === "SOL" ? solUsd : null;
    const lastTradePerRaw = live && counterUsd ? lastTradePriceInUsd(live, tok.mint, counterUsd) : null;
    const lastTradePerShare = lastTradePerRaw != null ? lastTradePerRaw / divisor : null;
    const volume24hUsd = live?.attributes.volume_usd?.h24 != null ? Number(live.attributes.volume_usd.h24) : null;
    const stale = volume24hUsd != null && volume24hUsd < 1;
    return {
      address: p.address,
      name: live?.attributes.name ?? p.name,
      dex: p.dex,
      counter,
      reserveUsd: live ? Number(live.attributes.reserve_in_usd ?? p.reserveUsd) : p.reserveUsd,
      volume24hUsd,
      stale,
      lastTradePerRaw,
      lastTradePerShare,
      lastTradePremiumBps: lastTradePerShare != null && compare && !stale ? premium(lastTradePerShare, compare) : null,
    };
  });

  return {
    mint: tok.mint,
    // The mint's own metadata has the issuer's casing ("TSLAx"); CoinGecko symbols are lowercase.
    symbol: facts?.symbol || tok.symbol.toUpperCase(),
    name: tok.name,
    issuerId: tok.issuerId,
    issuerName: tok.issuerName,
    decimals: facts?.decimals ?? tok.decimals,
    liquidityUsd: tok.liquidityUsd,
    facts,
    quote,
    units,
    perShare,
    premiumBps,
    suspect,
    pools,
    error,
  };
}

/**
 * The indexer's USD prices multiply the trade price by its own USD price for
 * the quote token (which drifts off $1 for USDC). Convert back to the trade
 * price in the counter token, then use our own counter-token USD price.
 */
export function lastTradePriceInUsd(pool: OnchainPool, mint: string, counterUsd: number): number | null {
  const a = pool.attributes;
  const baseUsd = Number(a.base_token_price_usd);
  const quoteUsd = Number(a.quote_token_price_usd);
  if (!(baseUsd > 0) || !(quoteUsd > 0)) return null;
  const isBase = stripNetwork(pool.relationships.base_token.data.id) === mint;
  const priceInCounter = isBase ? baseUsd / quoteUsd : quoteUsd / baseUsd;
  return priceInCounter * counterUsd;
}

export function premium(price: number, fair: number): number {
  return (price / fair - 1) * 10_000;
}

function groupBy<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    m.set(k, [...(m.get(k) ?? []), it]);
  }
  return m;
}
