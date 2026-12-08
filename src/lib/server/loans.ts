import "server-only";
import { cacheLife } from "next/cache";
import { getDerivativesForRwas } from "../coingecko";
import { fairValueNow, toVenueQuotes, type LivePerps } from "../fair-value";
import { getLivePerps } from "../live-perps";
import { getLoan, getUserObligationIds, KAMINO_STOCK_MARKETS, type KaminoLoan } from "../kamino";
import { classifySession, nextRegularOpen, sessionLabel, type Session } from "../market-hours";
import { shadowHealth, type ShadowHealth, type StockMark } from "../shadow-health";
import { getMintFacts } from "../solana/mint";
import { unitInfo } from "../units";
import { loadUniverse, type UniverseAsset, type UniverseToken } from "../universe";

export interface LoanView {
  market: { id: string; name: string };
  obligation: string;
  kamino: { currentLtv: number; maxLtv: number; liquidationLtv: number };
  debt: Array<{ symbol: string; amount: number; value: number }>;
  shadow: ShadowHealth;
}

export interface LoansResult {
  ok: boolean;
  reason?: string;
  wallet: string;
  asOf: string;
  session: Session;
  sessionLabel: string;
  nextRegularOpen: string;
  loans: LoanView[];
  warnings: string[];
}

/** Every Kamino loan this wallet has in a stock-collateral market, with shadow health at fair value. */
export async function getLoans(wallet: string): Promise<LoansResult> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });

  const now = new Date();
  const session = classifySession(now);
  const result: LoansResult = {
    ok: true,
    wallet,
    asOf: now.toISOString(),
    session,
    sessionLabel: sessionLabel(session),
    nextRegularOpen: nextRegularOpen(now).toISOString(),
    loans: [],
    warnings: [],
  };

  // 1. Loans in each stock market.
  const found = await Promise.all(
    KAMINO_STOCK_MARKETS.map(async (m) => {
      try {
        const ids = await getUserObligationIds(m.id, wallet);
        const loans = await Promise.all(ids.map((id) => getLoan(id)));
        return loans.map((loan) => ({ market: m, loan }));
      } catch (err) {
        result.warnings.push(`${m.name}: ${(err as Error).message.slice(0, 120)}`);
        return [];
      }
    }),
  );
  const loans = found
    .flat()
    .filter(({ loan }) => loan.loanInfo.collateral.deposits.length > 0 || loan.loanInfo.debt.borrows.length > 0);
  if (loans.length === 0) return result;

  // 2. Fair values and onchain multipliers for the stock collateral.
  const index = new Map<string, { asset: UniverseAsset; token: UniverseToken }>();
  for (const asset of loadUniverse().assets) for (const token of asset.tokens) index.set(token.mint, { asset, token });
  const stockMints = [
    ...new Set(loans.flatMap(({ loan }) => loan.loanInfo.collateral.deposits.map((d) => d.tokenMint)).filter((m) => index.has(m))),
  ];
  const assets = [...new Map(stockMints.map((m) => [index.get(m)!.asset.rwaId, index.get(m)!.asset])).values()];
  const [tickers, facts] = await Promise.all([
    getDerivativesForRwas(assets.filter((a) => a.hasPerps).map((a) => a.rwaId)).catch((err: Error) => {
      result.warnings.push(`Fair values unavailable: ${err.message.slice(0, 120)}`);
      return [];
    }),
    getMintFacts(stockMints, now).catch((err: Error) => {
      result.warnings.push(`Mint data unavailable: ${err.message.slice(0, 120)}`);
      return new Map();
    }),
  ]);
  const nowSec = Math.floor(now.getTime() / 1000);
  // CoinGecko's tickers are ~11 minutes old: bring each consensus up to date with live venue prices.
  const live: LivePerps = tickers.length ? await getLivePerps() : new Map();
  const fair = new Map(
    assets.map((a) => [a.rwaId, fairValueNow(toVenueQuotes(tickers.filter((t) => t.rwa_id === a.rwaId)), live, nowSec).value]),
  );

  const marks = new Map<string, StockMark>();
  for (const mint of stockMints) {
    const { asset, token } = index.get(mint)!;
    const units = unitInfo(asset, token);
    const fairPerShare = fair.get(asset.rwaId);
    if (!units.comparable || fairPerShare == null) continue;
    marks.set(mint, {
      rwaId: asset.rwaId,
      assetSymbol: asset.symbol,
      fairPerShare,
      divisor: (facts.get(mint)?.multiplier ?? 1) * units.unitsPerReference,
    });
  }

  // 3. Shadow health per loan.
  result.loans = loans.map(({ market, loan }: { market: (typeof KAMINO_STOCK_MARKETS)[number]; loan: KaminoLoan }) => ({
    market: { id: market.id, name: market.name },
    obligation: loan.loanId,
    kamino: {
      currentLtv: loan.loanInfo.currentLtv,
      maxLtv: loan.loanInfo.maxLtv,
      liquidationLtv: loan.loanInfo.liquidationLtv,
    },
    debt: loan.loanInfo.debt.borrows.map((b) => ({ symbol: b.tokenName, amount: Number(b.tokenAmount), value: Number(b.tokenValue) })),
    shadow: shadowHealth(loan, marks),
  }));
  return result;
}
