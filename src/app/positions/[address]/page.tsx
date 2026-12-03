import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Attribution } from "@/components/attribution";
import { AutoRefresh } from "@/components/auto-refresh";
import { LoansSection } from "@/components/loans-section";
import { PositionsLookup } from "@/components/positions-lookup";
import { AssetLogo, Num, Panel, SessionPill } from "@/components/ui";
import { bps, multiplier, pctDelta, price, relativeTime, shortAddress, tokenAmount, usdValue } from "@/lib/format";
import type { PositionRow, PositionsResult } from "@/lib/server/positions";
import { getPositions } from "@/lib/server/positions";
import { isAddress } from "@/lib/solana/rpc";

export default function PositionsPage(props: PageProps<"/positions/[address]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/positions" className="text-sm text-muted hover:text-ink">
        ← Positions
      </Link>
      <Suspense fallback={<p className="text-sm text-muted">Loading holdings and quoting a full exit for each position…</p>}>
        <PositionsView params={props.params} />
      </Suspense>
      <Suspense fallback={<p className="text-sm text-muted">Checking Kamino loans backed by stocks…</p>}>
        <Loans params={props.params} />
      </Suspense>
    </div>
  );
}

/** Collateral deposited in a lending market leaves the wallet, so loans render on their own. */
async function Loans({ params }: { params: PageProps<"/positions/[address]">["params"] }) {
  await connection();
  const { address } = await params;
  if (!isAddress(address)) return null;
  return <LoansSection wallet={address} />;
}

async function PositionsView({ params }: { params: PageProps<"/positions/[address]">["params"] }) {
  await connection();
  const { address } = await params;
  if (!isAddress(address)) notFound();
  const p = await getPositions(address);

  return (
    <>
      <AutoRefresh seconds={90} />
      <section className="flex flex-col gap-2">
        <h1 className="text-4xl leading-[1.05] font-bold tracking-tight">
          Positions{" "}
          <a className="num text-base font-normal text-muted underline" href={`https://solscan.io/account/${address}`} target="_blank" rel="noreferrer">
            {shortAddress(address)}
          </a>
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <SessionPill session={p.session} label={p.sessionLabel} />
          {p.session !== "regular" ? (
            <span>
              Fair values come from 24/7 perps; regular session opens <Num>{relativeTime(p.nextRegularOpen)}</Num>.
            </span>
          ) : null}
          <span>
            Updated <Num>{relativeTime(p.asOf)}</Num>
          </span>
        </div>
      </section>

      {!p.ok ? (
        <p className="text-sm text-warn">{p.reason}</p>
      ) : p.rows.length === 0 ? (
        <Panel title="No tokenized stocks in the wallet itself">
          <p className="px-4 py-3 text-sm text-muted">
            The wallet&apos;s balance holds no tokenized stocks Fairmark tracks (stock tokens deposited as loan collateral are
            shown below)
            {p.wallet.totalValueUsd != null ? (
              <>
                {" "}
                (it holds <Num>{usdValue(p.wallet.totalValueUsd)}</Num> in {p.wallet.otherHoldings} other tokens)
              </>
            ) : null}
            . Try another address:
          </p>
          <div className="px-4 pb-4">
            <PositionsLookup />
          </div>
        </Panel>
      ) : (
        <>
          <Summary p={p} />
          <Holdings rows={p.rows} />
          <p className="text-xs text-muted">
            Shares = raw balance × the token&apos;s onchain multiplier (what your wallet shows; CoinGecko reports raw balances).
            &ldquo;Sell on Solana now&rdquo; is a real Jupiter quote for the whole position, so it includes price impact. PnL comes from
            CoinGecko&apos;s record of this wallet&apos;s DEX trades.
            {p.wallet.otherHoldings > 0 && p.wallet.otherValueUsd != null ? (
              <>
                {" "}
                The wallet also holds <Num>{usdValue(p.wallet.otherValueUsd)}</Num> in {p.wallet.otherHoldings} other tokens.
              </>
            ) : null}
          </p>
        </>
      )}
      {p.warnings.length ? <p className="text-xs text-warn">Partial data: {p.warnings.join(" · ")}</p> : null}
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-panel p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
      {sub ? <div className="mt-1 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}

function Summary({ p }: { p: PositionsResult }) {
  const t = p.totals;
  const exitVsFair = t.exitValueUsd != null && t.exitFairValueUsd ? (t.exitValueUsd / t.exitFairValueUsd - 1) * 10_000 : null;
  return (
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Value at fair (24/7)" value={<Num>{usdValue(t.fairValueUsd, false)}</Num>} sub={`${p.rows.length} stock tokens`} />
      <Stat
        label="Sell on Solana now"
        value={<Num>{usdValue(t.exitValueUsd, false)}</Num>}
        sub={
          exitVsFair != null ? (
            <>
              <Num>{bps(exitVsFair)}</Num> vs <Num>{usdValue(t.exitFairValueUsd)}</Num> fair
              {t.noRoute ? `; ${t.noRoute} with no route` : ""}
            </>
          ) : (
            "no exit quote"
          )
        }
      />
      <Stat
        label="Market value (last trades)"
        value={<Num>{usdValue(t.marketValueUsd, false)}</Num>}
        sub="CoinGecko wallet data"
      />
      <Stat
        label="Unrealized PnL at fair"
        value={<Num>{usdValue(t.unrealizedAtFairUsd, false)}</Num>}
        sub={
          t.unrealizedMarketUsd != null ? (
            <>
              <Num>{usdValue(t.unrealizedMarketUsd, false)}</Num> at market prices
            </>
          ) : (
            "no DEX buys on record"
          )
        }
      />
    </section>
  );
}

function Holdings({ rows }: { rows: PositionRow[] }) {
  return (
    <Panel title="Holdings" aside={<>Largest first</>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Asset</th>
              <th className="px-3 py-2 text-right font-medium">Shares</th>
              <th className="px-3 py-2 text-right font-medium">Fair / share</th>
              <th className="px-3 py-2 text-right font-medium">Value at fair</th>
              <th className="px-3 py-2 text-right font-medium">Sell on Solana now</th>
              <th className="px-3 py-2 text-right font-medium">vs fair</th>
              <th className="px-4 py-2 text-right font-medium">Unrealized at fair</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.mint} className="border-b border-line align-top last:border-0">
                <td className="px-4 py-2.5">
                  <Link href={`/stock/${r.rwaId}`} className="flex items-center gap-2.5">
                    <AssetLogo src={r.image} alt="" />
                    <span className="flex flex-col leading-tight">
                      <span className="font-medium">
                        {r.assetSymbol} <span className="font-normal text-muted">{r.symbol}</span>
                      </span>
                      <span className="text-xs text-muted">{r.issuerName}</span>
                    </span>
                  </Link>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                    {r.multiplier !== 1 ? <span>Multiplier <Num>{multiplier(r.multiplier)}</Num></span> : null}
                    {r.pendingMultiplier ? (
                      <span className="text-warn">
                        Next <Num>{pctDelta(r.pendingMultiplier.change, 3)}</Num>{" "}
                        <Num>{relativeTime(new Date(r.pendingMultiplier.effectiveAt * 1000))}</Num>
                      </span>
                    ) : null}
                    {r.paused ? <span className="text-warn">Transfers paused</span> : null}
                    {r.unitsNote ? <span>{r.unitsNote}</span> : null}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Num>{tokenAmount(r.values.shares, r.fairPerShare ?? r.marketPricePerRaw)}</Num>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Num>{price(r.fairPerShare)}</Num>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Num>{usdValue(r.values.fairValueUsd, false)}</Num>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Num>{usdValue(r.exitUsd, false)}</Num>
                  {r.exitRoute ? <div className="text-xs text-muted">{r.exitRoute.join(" → ")}</div> : null}
                  {r.exitError ? <div className="text-xs text-warn">no route</div> : null}
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Num className={r.values.exitVsFairBps != null && r.values.exitVsFairBps < -50 ? "text-warn" : "text-muted"}>
                    {bps(r.values.exitVsFairBps)}
                  </Num>
                  {r.values.exitVsFairBps != null && r.values.exitVsFairBps < -500 ? (
                    <div className="max-w-[11rem] text-xs text-muted">Too large for DEX liquidity; issuers redeem size directly</div>
                  ) : null}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Num>{usdValue(r.values.unrealizedAtFairUsd, false)}</Num>
                  {r.unrealizedPnlUsdMarket != null ? (
                    <div className="text-xs text-muted">
                      <Num>{usdValue(r.unrealizedPnlUsdMarket, false)}</Num> at market
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Attribution also="exit quotes by Jupiter" />
    </Panel>
  );
}
