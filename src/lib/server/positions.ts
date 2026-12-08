import "server-only";
import { cacheLife } from "next/cache";
import { getDerivativesForRwas, getWalletBalances, getWalletPnl, type WalletTokenPnl } from "../coingecko";
import { coingeckoConfig } from "../config";
import { fairValueNow, toVenueQuotes, type FairMethod, type LivePerps } from "../fair-value";
import { getLivePerps } from "../live-perps";
import { getQuote, USDC_MINT } from "../jupiter";
import { classifySession, nextRegularOpen, sessionLabel, type Session } from "../market-hours";
import { sum, valuePosition, type PositionValues } from "../positions";
import { getMintFacts, type MultiplierChange } from "../solana/mint";
import { unitInfo } from "../units";
import { loadUniverse, type UniverseAsset, type UniverseToken } from "../universe";

const MAX_EXIT_QUOTES = 10;

export interface PositionRow {
  mint: string;
  symbol: string;
  issuerName: string;
  rwaId: string;
  assetSymbol: string;
  assetName: string;
  image: string | null;
  comparable: boolean;
  unitsNote: string | null;
  rawTokens: number;
  multiplier: number;
  fairPerShare: number | null;
  fairMethod: FairMethod;
  marketPricePerRaw: number | null;
  values: PositionValues;
  exitUsd: number | null;
  exitRoute: string[] | null;
  exitError: string | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsdMarket: number | null;
  paused: boolean | null;
  pendingMultiplier: MultiplierChange | null;
}

export interface PositionsResult {
  ok: boolean;
  reason?: string;
  address: string;
  asOf: string;
  session: Session;
  sessionLabel: string;
  nextRegularOpen: string;
  rows: PositionRow[];
  totals: {
    fairValueUsd: number | null;
    marketValueUsd: number | null;
    /** Sum of full-size sell quotes, over the positions that got one */
    exitValueUsd: number | null;
    /** Fair value of those same positions, so the two compare like with like */
    exitFairValueUsd: number | null;
    /** Positions with no sell route on Solana */
    noRoute: number;
    unrealizedAtFairUsd: number | null;
    unrealizedMarketUsd: number | null;
  };
  wallet: { totalValueUsd: number | null; otherValueUsd: number | null; otherHoldings: number };
  warnings: string[];
}

const num = (s: string | number | null | undefined) => (s == null || s === "" ? null : Number(s));

/** Every tracked stock token in a wallet, valued at 24/7 fair value and at a real full-size exit. */
export async function getPositions(address: string): Promise<PositionsResult> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });

  const now = new Date();
  const session = classifySession(now);
  const base: PositionsResult = {
    ok: false,
    address,
    asOf: now.toISOString(),
    session,
    sessionLabel: sessionLabel(session),
    nextRegularOpen: nextRegularOpen(now).toISOString(),
    rows: [],
    totals: {
      fairValueUsd: null,
      marketValueUsd: null,
      exitValueUsd: null,
      exitFairValueUsd: null,
      noRoute: 0,
      unrealizedAtFairUsd: null,
      unrealizedMarketUsd: null,
    },
    wallet: { totalValueUsd: null, otherValueUsd: null, otherHoldings: 0 },
    warnings: [],
  };
  if (coingeckoConfig().plan !== "pro") {
    return { ...base, reason: "Positions use CoinGecko's wallet endpoints, which need an Analyst API key (COINGECKO_API_KEY)." };
  }

  let balances;
  try {
    balances = await getWalletBalances(address);
  } catch (err) {
    return { ...base, reason: `Couldn't load this wallet's holdings: ${(err as Error).message.slice(0, 160)}` };
  }

  const index = new Map<string, { asset: UniverseAsset; token: UniverseToken }>();
  for (const asset of loadUniverse().assets) for (const token of asset.tokens) index.set(token.mint, { asset, token });
  const held = balances.balances.filter((b) => index.has(b.address) && Number(b.balance_raw) > 0);
  const walletTotal = num(balances.total_value_usd);

  if (held.length === 0) {
    return {
      ...base,
      ok: true,
      wallet: { totalValueUsd: walletTotal, otherValueUsd: walletTotal, otherHoldings: balances.balances.length },
    };
  }

  const warnings: string[] = [];
  const heldAssets = [...new Map(held.map((b) => [index.get(b.address)!.asset.rwaId, index.get(b.address)!.asset])).values()];
  const [tickers, facts, pnl] = await Promise.all([
    getDerivativesForRwas(heldAssets.filter((a) => a.hasPerps).map((a) => a.rwaId)).catch((err: Error) => {
      warnings.push(`Fair values unavailable: ${err.message.slice(0, 120)}`);
      return [];
    }),
    getMintFacts(held.map((b) => b.address), now).catch((err: Error) => {
      warnings.push(`Mint data unavailable: ${err.message.slice(0, 120)}`);
      return new Map();
    }),
    getWalletPnl(address).catch((err: Error) => {
      warnings.push(`PnL unavailable: ${err.message.slice(0, 120)}`);
      return null;
    }),
  ]);
  const nowSec = Math.floor(now.getTime() / 1000);
  // CoinGecko's tickers are ~11 minutes old: bring each consensus up to date with live venue prices.
  const live: LivePerps = tickers.length ? await getLivePerps() : new Map();
  const fairByRwa = new Map(
    heldAssets.map((a) => [a.rwaId, fairValueNow(toVenueQuotes(tickers.filter((t) => t.rwa_id === a.rwaId)), live, nowSec)]),
  );
  const pnlByMint = new Map<string, WalletTokenPnl>((pnl?.token_stats ?? []).map((t) => [t.address, t]));

  // Real exits: quote selling each whole balance for USDC, largest positions first.
  const byValue = [...held].sort((a, b) => (num(b.value_usd) ?? 0) - (num(a.value_usd) ?? 0));
  const exits = new Map<string, { usd: number; route: string[] } | { error: string }>();
  for (const b of byValue.slice(0, MAX_EXIT_QUOTES)) {
    try {
      const q = await getQuote(b.address, USDC_MINT, BigInt(b.balance_raw), 100);
      exits.set(b.address, { usd: Number(q.outAmount) / 1e6, route: [...new Set(q.routePlan.map((r) => r.swapInfo.label))] });
    } catch (err) {
      exits.set(b.address, { error: (err as Error).message.slice(0, 120) });
    }
  }

  const rows: PositionRow[] = byValue.map((b) => {
    const { asset, token } = index.get(b.address)!;
    const f = facts.get(b.address);
    const units = unitInfo(asset, token);
    const multiplier = f?.multiplier ?? 1;
    const fair = fairByRwa.get(asset.rwaId);
    const fairPerShare = units.comparable ? (fair?.value ?? null) : null;
    const exit = exits.get(b.address);
    const exitUsd = exit && "usd" in exit ? exit.usd : null;
    const p = pnlByMint.get(b.address);
    const rawTokens = Number(b.balance_raw) / 10 ** b.decimals;
    return {
      mint: b.address,
      symbol: f?.symbol || b.symbol,
      issuerName: token.issuerName,
      rwaId: asset.rwaId,
      assetSymbol: asset.symbol,
      assetName: asset.name,
      image: asset.image,
      comparable: units.comparable,
      unitsNote: units.note,
      rawTokens,
      multiplier,
      fairPerShare,
      fairMethod: fair?.method ?? "none",
      marketPricePerRaw: num(b.price_usd),
      values: valuePosition({
        rawTokens,
        divisor: multiplier * units.unitsPerReference,
        fairPerShare,
        marketPricePerRaw: num(b.price_usd),
        exitUsd,
        unrealizedMarketUsd: num(p?.unrealized_pnl_usd),
      }),
      exitUsd,
      exitRoute: exit && "route" in exit ? exit.route : null,
      exitError: exit && "error" in exit ? exit.error : null,
      realizedPnlUsd: num(p?.realized_pnl_usd),
      unrealizedPnlUsdMarket: num(p?.unrealized_pnl_usd),
      paused: f?.paused ?? null,
      pendingMultiplier: f?.pendingMultiplier ?? null,
    };
  });

  const marketValueUsd = sum(rows.map((r) => r.values.marketValueUsd));
  const quotedRows = rows.filter((r) => r.exitUsd != null && r.values.fairValueUsd != null);
  return {
    ...base,
    ok: true,
    rows,
    totals: {
      fairValueUsd: sum(rows.map((r) => r.values.fairValueUsd)),
      marketValueUsd,
      exitValueUsd: sum(quotedRows.map((r) => r.exitUsd)),
      exitFairValueUsd: sum(quotedRows.map((r) => r.values.fairValueUsd)),
      noRoute: rows.filter((r) => r.exitError != null).length,
      unrealizedAtFairUsd: sum(rows.map((r) => r.values.unrealizedAtFairUsd)),
      unrealizedMarketUsd: sum(rows.map((r) => r.unrealizedPnlUsdMarket)),
    },
    wallet: {
      totalValueUsd: walletTotal,
      otherValueUsd: walletTotal != null && marketValueUsd != null ? Math.max(0, walletTotal - marketValueUsd) : null,
      otherHoldings: balances.balances.length - held.length,
    },
    warnings,
  };
}
