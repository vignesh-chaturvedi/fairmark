import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Attribution } from "@/components/attribution";
import { AutoRefresh } from "@/components/auto-refresh";
import { HeatLegend, MarketMap } from "@/components/market-map";
import { AssetLogo, Num, Panel, PremiumBadge, SessionPill } from "@/components/ui";
import { boardQuote } from "@/lib/board";
import { bps, price, relativeTime, usdValue } from "@/lib/format";
import type { AssetSnapshot } from "@/lib/snapshot";
import { getBoardSnapshot } from "@/lib/server/data";

export default function BoardPage() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
        <div className="flex max-w-3xl flex-col gap-3">
          <h1 className="text-4xl leading-[1.05] font-bold tracking-tight text-balance sm:text-[44px]">
            What is every stock token on Solana really worth, right now?
          </h1>
          <p className="text-base text-pretty text-muted">
            Each tile is a stock. Its size is its liquidity on Solana; its colour is how far the cheapest token is from a fair
            value per share, priced from 24/7 perpetual futures and each mint&apos;s dividend multiplier.
          </p>
        </div>
        <div className="w-full max-w-sm">
          <HeatLegend />
        </div>
      </section>
      <Suspense fallback={<BoardSkeleton />}>
        <Board />
      </Suspense>
      <HowItWorks />
    </div>
  );
}

async function Board() {
  await connection();
  const snap = await getBoardSnapshot();
  const assets = [...snap.assets].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const unpriced = assets.filter((a) => a.fair.value == null).map((a) => a.name.replace(/ \(Pre-IPO\)$/, ""));

  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="-mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
        <SessionPill session={snap.session} label={snap.sessionLabel} />
        {snap.session !== "regular" ? (
          <span>
            Regular session opens <Num>{relativeTime(snap.nextRegularOpen)}</Num>; fair value now comes from 24/7 perps.
          </span>
        ) : (
          <span>Fair value tracks the venues&apos; live index prices.</span>
        )}
        <span>
          Updated <Num>{relativeTime(snap.t)}</Num> ·{" "}
          {snap.source === "recorder"
            ? `executable quotes at $${snap.quoteSizeUsd.toLocaleString("en-US")}`
            : "indicative pool prices (recorder offline)"}
        </span>
      </div>

      <MarketMap assets={assets} />

      <div className="-mt-4 flex flex-wrap justify-between gap-x-6 gap-y-1 text-xs text-muted">
        <p>
          Numbers are bps vs fair value: the mid of a real $1,000 buy and sell on Solana, per share. Grey tiles marked ~ only
          have a last trade, not an executable quote.
        </p>
        {unpriced.length ? (
          <p>
            No fair value yet (no perps): {unpriced.slice(0, 5).join(", ")}
            {unpriced.length > 5 ? ` and ${unpriced.length - 5} more` : ""}.
          </p>
        ) : null}
      </div>

      <Panel title={`All ${assets.length} assets with Solana liquidity`} aside={<>Sorted by liquidity</>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2.5 font-medium">Asset</th>
                <th className="px-3 py-2.5 text-right font-medium">Fair value / share</th>
                <th className="px-3 py-2.5 text-right font-medium">Venues</th>
                <th className="px-3 py-2.5 font-medium">Best Solana token</th>
                <th className="px-3 py-2.5 font-medium">vs fair</th>
                <th className="px-3 py-2.5 text-right font-medium">Spread</th>
                <th className="px-4 py-2.5 text-right font-medium">Liquidity</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <BoardRow key={a.rwaId} a={a} />
              ))}
            </tbody>
          </table>
        </div>
        <Attribution also="executable quotes by Jupiter" />
      </Panel>

      {snap.warnings.length > 0 ? <p className="text-xs text-warn">Partial data: {snap.warnings.join(" · ")}</p> : null}
    </>
  );
}

function BoardRow({ a }: { a: AssetSnapshot }) {
  const q = boardQuote(a);

  return (
    <tr className="border-b border-line last:border-0 hover:bg-panel-2">
      <td className="px-4 py-2.5">
        <Link href={`/stock/${a.rwaId}`} className="flex items-center gap-2.5">
          <AssetLogo src={a.image} alt="" />
          <span className="flex flex-col leading-tight">
            <span className="font-semibold">{a.symbol}</span>
            <span className="text-xs text-muted">{a.name}</span>
          </span>
        </Link>
      </td>
      <td className="px-3 py-2.5 text-right">
        <Num>{price(a.fair.value)}</Num>
        <div className="text-xs text-muted">
          {a.fair.method === "index-median" ? "index" : a.fair.method === "perp-oi-median" ? "perps" : "no perps"}
        </div>
      </td>
      <td className="px-3 py-2.5 text-right">
        <Num className="text-muted">{a.fair.venuesUsed || "--"}</Num>
      </td>
      <td className="px-3 py-2.5">
        {q ? (
          <span className="flex flex-col leading-tight">
            <span>{q.token.symbol}</span>
            <span className="text-xs text-muted">
              {q.token.issuerName}
              {q.indicative ? " · deepest pool" : " · cheapest to buy"}
            </span>
          </span>
        ) : (
          <span className="text-muted">--</span>
        )}
      </td>
      <td className="px-3 py-2.5">
        <PremiumBadge value={q?.premiumBps} indicative={q?.indicative} />
      </td>
      <td className="px-3 py-2.5 text-right">
        <Num className="text-muted">{q?.spreadBps != null ? bps(q.spreadBps).replace("+", "") : "--"}</Num>
      </td>
      <td className="px-4 py-2.5 text-right">
        <Num>{usdValue(a.liquidityUsd)}</Num>
      </td>
    </tr>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex min-h-96 items-center justify-center rounded-xl border border-line bg-panel p-6 text-sm text-muted">
      Pricing every stock token on Solana… (the first load can take a few seconds)
    </div>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" className="grid scroll-mt-6 gap-4 text-sm sm:grid-cols-3">
      <div className="rounded-xl border border-line bg-panel p-5">
        <h3 className="mb-1.5 text-base font-semibold">1 · Fair value, 24/7</h3>
        <p className="text-muted">
          CoinGecko lists every perpetual future on each stock across venues. In the US regular session we take the median of
          the venues&apos; index prices; at any other time, the open-interest-weighted median of perp prices.
        </p>
      </div>
      <div className="rounded-xl border border-line bg-panel p-5">
        <h3 className="mb-1.5 text-base font-semibold">2 · Per share, not per token</h3>
        <p className="text-muted">
          Issuers fold reinvested dividends into a Token-2022 multiplier on the mint. Swaps use raw amounts, so one SPYx token
          is worth more than one SPY share. We read the multiplier from Solana and divide it out.
        </p>
      </div>
      <div className="rounded-xl border border-line bg-panel p-5">
        <h3 className="mb-1.5 text-base font-semibold">3 · Executable, not last trade</h3>
        <p className="text-muted">
          Indexers report last trades and price USDC slightly off $1. We quote a real $1,000 buy and sell through Jupiter and
          compare that per-share price with fair value.
        </p>
      </div>
    </section>
  );
}
