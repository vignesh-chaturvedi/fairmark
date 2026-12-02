import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Attribution } from "@/components/attribution";
import { AutoRefresh } from "@/components/auto-refresh";
import { AssetLogo, Num, Panel, PremiumBadge, SessionPill } from "@/components/ui";
import { bps, price, relativeTime, usdValue } from "@/lib/format";
import type { AssetSnapshot } from "@/lib/snapshot";
import { getBoardSnapshot } from "@/lib/server/data";
import { SUSPECT_PREMIUM_BPS } from "@/lib/units";

export default function BoardPage() {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">What is every stock token on Solana really worth, right now?</h1>
        <p className="max-w-3xl text-sm text-muted">
          Tokenized stocks trade 24/7 on Solana; the stock market doesn&apos;t. Fairmark prices one share from perpetual futures
          on many venues, reads each token&apos;s dividend multiplier from its Solana mint, and compares what you&apos;d actually
          pay on Solana with what the share is worth.
        </p>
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

  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <SessionPill session={snap.session} label={snap.sessionLabel} />
        {snap.session !== "regular" ? (
          <span>
            Regular session opens <Num>{relativeTime(snap.nextRegularOpen)}</Num>. Fair value now comes from 24/7 perps.
          </span>
        ) : (
          <span>Fair value tracks the venues&apos; live index prices.</span>
        )}
        <span>
          Updated <Num>{relativeTime(snap.t)}</Num> ·{" "}
          {snap.source === "recorder" ? `executable quotes at $${snap.quoteSizeUsd.toLocaleString("en-US")}` : "indicative pool prices (recorder offline)"}
        </span>
      </div>

      <Panel title={`${assets.length} assets with Solana liquidity`} aside={<>Sorted by liquidity</>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2 font-medium">Asset</th>
                <th className="px-3 py-2 text-right font-medium">Fair value / share</th>
                <th className="px-3 py-2 text-right font-medium">Venues</th>
                <th className="px-3 py-2 font-medium">Best Solana token</th>
                <th className="px-3 py-2 font-medium">vs fair</th>
                <th className="px-3 py-2 text-right font-medium">Spread</th>
                <th className="px-4 py-2 text-right font-medium">Liquidity</th>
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

      {snap.warnings.length > 0 ? (
        <p className="text-xs text-warn">Partial data: {snap.warnings.join(" · ")}</p>
      ) : null}
    </>
  );
}

function BoardRow({ a }: { a: AssetSnapshot }) {
  const best = a.bestBuy ? a.tokens.find((t) => t.mint === a.bestBuy!.mint) : undefined;
  // Without executable quotes, fall back to the last trade on the deepest USD/SOL pool.
  const fallback = !best
    ? a.tokens
        .flatMap((t) => t.pools.map((p) => ({ t, p })))
        .filter(
          (x) =>
            x.p.lastTradePremiumBps != null &&
            x.p.counter !== "other" &&
            Math.abs(x.p.lastTradePremiumBps) <= SUSPECT_PREMIUM_BPS,
        )
        .sort((x, y) => y.p.reserveUsd - x.p.reserveUsd)[0]
    : undefined;
  const shown = best ?? fallback?.t;

  return (
    <tr className="border-b border-line last:border-0 hover:bg-panel-2">
      <td className="px-4 py-2.5">
        <Link href={`/stock/${a.rwaId}`} className="flex items-center gap-2.5">
          <AssetLogo src={a.image} alt="" />
          <span className="flex flex-col leading-tight">
            <span className="font-medium">{a.symbol}</span>
            <span className="text-xs text-muted">{a.name}</span>
          </span>
        </Link>
      </td>
      <td className="px-3 py-2.5 text-right">
        <Num>{price(a.fair.value)}</Num>
        <div className="text-xs text-muted">{a.fair.method === "index-median" ? "index" : a.fair.method === "perp-oi-median" ? "perps" : "no perps"}</div>
      </td>
      <td className="px-3 py-2.5 text-right">
        <Num className="text-muted">{a.fair.venuesUsed || "--"}</Num>
      </td>
      <td className="px-3 py-2.5">
        {shown ? (
          <span className="flex flex-col leading-tight">
            <span>{shown.symbol}</span>
            <span className="text-xs text-muted">
              {shown.issuerName}
              {best ? " · cheapest to buy" : " · deepest pool"}
            </span>
          </span>
        ) : (
          <span className="text-muted">--</span>
        )}
      </td>
      <td className="px-3 py-2.5">
        {best ? (
          <PremiumBadge value={best.premiumBps?.mid} />
        ) : (
          <PremiumBadge value={fallback?.p.lastTradePremiumBps} indicative />
        )}
      </td>
      <td className="px-3 py-2.5 text-right">
        <Num className="text-muted">{best?.quote ? bps(best.quote.spreadBps).replace("+", "") : "--"}</Num>
      </td>
      <td className="px-4 py-2.5 text-right">
        <Num>{usdValue(a.liquidityUsd)}</Num>
      </td>
    </tr>
  );
}

function BoardSkeleton() {
  return (
    <div className="rounded-lg border border-line bg-panel p-6 text-sm text-muted">
      Pricing every stock token on Solana… (the first load can take a few seconds)
    </div>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" className="grid gap-4 text-sm sm:grid-cols-3">
      <div className="rounded-lg border border-line bg-panel p-4">
        <h3 className="mb-1 font-semibold">1 · Fair value, 24/7</h3>
        <p className="text-muted">
          CoinGecko lists every perpetual future on each stock across venues. In the US regular session we take the median of
          the venues&apos; index prices; at any other time, the open-interest-weighted median of perp prices.
        </p>
      </div>
      <div className="rounded-lg border border-line bg-panel p-4">
        <h3 className="mb-1 font-semibold">2 · Per share, not per token</h3>
        <p className="text-muted">
          Issuers fold reinvested dividends into a Token-2022 multiplier on the mint. Swaps use raw amounts, so one SPYx token
          is worth more than one SPY share. We read the multiplier from Solana and divide it out.
        </p>
      </div>
      <div className="rounded-lg border border-line bg-panel p-4">
        <h3 className="mb-1 font-semibold">3 · Executable, not last trade</h3>
        <p className="text-muted">
          Indexers report last trades and price USDC slightly off $1. We quote a real $1,000 buy and sell through Jupiter and
          compare that per-share price with fair value.
        </p>
      </div>
    </section>
  );
}
