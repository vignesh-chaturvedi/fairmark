import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Attribution } from "@/components/attribution";
import { AutoRefresh } from "@/components/auto-refresh";
import { BuyAtFair } from "@/components/buy-at-fair";
import { PremiumChart } from "@/components/premium-chart";
import { getPremiumHistory } from "@/lib/server/history";
import { AssetLogo, Num, Panel, PremiumBadge, SessionPill } from "@/components/ui";
import { exclusionLabel, methodLabel } from "@/lib/fair-value";
import { bps, funding, multiplier, pctDelta, price, relativeTime, shortAddress, usdValue } from "@/lib/format";
import type { AssetSnapshot, TokenSnapshot } from "@/lib/snapshot";
import { getAssetSnapshot } from "@/lib/server/data";

export default function StockPage(props: PageProps<"/stock/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="text-sm text-muted hover:text-ink">
        ← All stocks
      </Link>
      <Suspense fallback={<p className="text-sm text-muted">Quoting every Solana token for this stock…</p>}>
        <StockView params={props.params} />
      </Suspense>
    </div>
  );
}

async function StockView({ params }: { params: PageProps<"/stock/[id]">["params"] }) {
  // Live data with "updated x ago" times: always render at request time.
  await connection();
  const { id } = await params;
  const snap = await getAssetSnapshot(id);
  const a = snap?.assets[0];
  if (!snap || !a) notFound();

  return (
    <>
      <AutoRefresh seconds={60} />
      <Header a={a} session={snap.session} sessionLabel={snap.sessionLabel} nextOpen={snap.nextRegularOpen} t={snap.t} />
      <BuyAtFair
        rwaId={a.rwaId}
        symbol={a.symbol}
        available={a.fair.value != null && a.tokens.some((t) => t.units?.comparable)}
      />
      <Suspense fallback={<p className="text-sm text-muted">Loading premium history…</p>}>
        <HistoryPanel rwaId={a.rwaId} />
      </Suspense>
      <Panel title="Solana tokens for this asset" aside={<>Executable quotes for a ${snap.quoteSizeUsd.toLocaleString("en-US")} trade</>}>
        <div className="grid gap-px bg-line sm:grid-cols-2">
          {a.tokens.map((t) => (
            <TokenCard key={t.mint} t={t} />
          ))}
        </div>
        <Attribution also="executable quotes by Jupiter · multipliers read from Solana" />
      </Panel>
      <Pools a={a} />
      <Venues a={a} t={snap.t} />
      {snap.warnings.length > 0 ? <p className="text-xs text-warn">Partial data: {snap.warnings.join(" · ")}</p> : null}
    </>
  );
}

const etWhen = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });

/** Premium vs fair value over the recorder's history, per Solana token. */
async function HistoryPanel({ rwaId }: { rwaId: string }) {
  const h = await getPremiumHistory(rwaId, 72);
  if (!h) return null; // this machine has no recorder history for the asset yet
  const hours = Math.round((h.to - h.from) / 3600_000);
  return (
    <Panel title={`Premium vs fair value, last ${hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hours`}`} aside={<>Mid of a $1,000 round trip, per share</>}>
      <div className="flex flex-col gap-3 p-4">
        <ul className="flex flex-col gap-1 text-sm">
          {h.series.map((s) => (
            <li key={s.mint} className="text-muted">
              <span className="font-medium text-ink">{s.symbol}</span> {s.issuerName}: latest <Num className="text-ink">{bps(s.stats.current)}</Num>
              {s.stats.regularAvg != null ? (
                <>
                  {" · "}regular session avg <Num className="text-ink">{bps(s.stats.regularAvg)}</Num>
                </>
              ) : null}
              {s.stats.offHoursAvg != null ? (
                <>
                  {" · "}US closed avg <Num className="text-ink">{bps(s.stats.offHoursAvg)}</Num>
                </>
              ) : null}
              {s.stats.widest ? (
                <>
                  {" · "}widest <Num className="text-ink">{bps(s.stats.widest.value)}</Num> ({etWhen.format(s.stats.widest.t)} ET)
                </>
              ) : null}
            </li>
          ))}
        </ul>
        <PremiumChart
          series={h.series.map((s) => ({ key: s.mint, label: s.symbol, sublabel: s.issuerName, points: s.points }))}
          bands={h.bands}
          from={h.from}
          to={h.to}
        />
      </div>
      <Attribution also="executable quotes by Jupiter" />
    </Panel>
  );
}

function Header({
  a,
  session,
  sessionLabel,
  nextOpen,
  t,
}: {
  a: AssetSnapshot;
  session: Parameters<typeof SessionPill>[0]["session"];
  sessionLabel: string;
  nextOpen: string;
  t: string;
}) {
  const f = a.fair;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <AssetLogo src={a.image} alt="" />
        <h1 className="text-2xl font-semibold tracking-tight">
          {a.name} <span className="text-muted">{a.symbol}</span>
        </h1>
      </div>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <div className="text-xs text-muted">Fair value per share</div>
          <Num className="text-3xl font-semibold">{price(f.value)}</Num>
        </div>
        <div className="text-sm">
          <div className="text-xs text-muted">Venue range (25th–75th pct, by open interest)</div>
          <Num>
            {price(f.low)} – {price(f.high)}
          </Num>{" "}
          <span className="text-xs text-muted">
            (<Num>{f.bandBps != null ? bps(f.bandBps).replace("+", "") : "--"}</Num> wide, {f.venuesUsed} venues)
          </span>
        </div>
        <div className="flex flex-col items-start gap-1 text-xs text-muted">
          <SessionPill session={session} label={sessionLabel} />
          <span>
            {methodLabel[f.method]} · updated <Num>{relativeTime(t)}</Num>
            {session !== "regular" ? (
              <>
                {" "}
                · regular session <Num>{relativeTime(nextOpen)}</Num>
              </>
            ) : null}
          </span>
        </div>
      </div>
    </section>
  );
}

function TokenCard({ t }: { t: TokenSnapshot }) {
  const f = t.facts;
  return (
    <div className="flex flex-col gap-3 bg-panel p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-medium">{t.symbol}</div>
          <div className="text-xs text-muted">
            {t.issuerName} ·{" "}
            <a className="underline hover:text-ink" href={`https://solscan.io/token/${t.mint}`} target="_blank" rel="noreferrer">
              <Num>{shortAddress(t.mint)}</Num>
            </a>
          </div>
        </div>
        <PremiumBadge value={t.premiumBps?.mid} suspect={t.suspect} notComparable={t.units?.comparable === false} />
      </div>
      {t.units?.note ? <p className="-mt-1 text-xs text-muted">{t.units.note}</p> : null}

      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted">Buy (ask) / share</dt>
          <dd>
            <Num>{price(t.perShare?.ask)}</Num>
          </dd>
          <dd className="text-xs text-muted">
            <Num>{bps(t.premiumBps?.ask)}</Num>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Sell (bid) / share</dt>
          <dd>
            <Num>{price(t.perShare?.bid)}</Num>
          </dd>
          <dd className="text-xs text-muted">
            <Num>{bps(t.premiumBps?.bid)}</Num>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Liquidity</dt>
          <dd>
            <Num>{usdValue(t.liquidityUsd)}</Num>
          </dd>
          <dd className="text-xs text-muted">{t.quote ? t.quote.route.join(" → ") : t.error ? "quote failed" : "--"}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-muted">
        <span title="Token-2022 scaled UI amount multiplier read from the mint. Pool prices are per raw token; per share = price ÷ multiplier.">
          Multiplier <Num className="text-ink">{multiplier(f?.multiplier)}</Num>
        </span>
        {f?.pendingMultiplier ? (
          <span className="text-warn">
            Next: <Num>{multiplier(f.pendingMultiplier.to)}</Num> ({pctDelta(f.pendingMultiplier.change, 3)}){" "}
            <Num>{relativeTime(new Date(f.pendingMultiplier.effectiveAt * 1000))}</Num>
          </span>
        ) : null}
        <span>
          {f?.paused ? (
            <b className="text-warn">Transfers paused by issuer</b>
          ) : f?.paused === false ? (
            "Transfers active"
          ) : f?.program === "spl-token" ? (
            "Classic SPL token (no pause switch)"
          ) : (
            "No pause switch"
          )}
        </span>
        {f?.permanentDelegate ? <span title={f.permanentDelegate}>Issuer can move or burn holders&apos; tokens (permanent delegate)</span> : null}
      </div>
    </div>
  );
}

function Pools({ a }: { a: AssetSnapshot }) {
  // A pool between two of this asset's tokens (e.g. TSLA / TSLAx) is listed under both: show it once.
  const seen = new Set<string>();
  const rows = a.tokens
    .flatMap((t) => t.pools.map((p) => ({ t, p })))
    .filter(({ p }) => (seen.has(p.address) ? false : (seen.add(p.address), true)))
    .sort((x, y) => y.p.reserveUsd - x.p.reserveUsd);
  return (
    <Panel title="Pools" aside={<>Last-trade prices are indicative</>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Pair</th>
              <th className="px-3 py-2 font-medium">DEX</th>
              <th className="px-3 py-2 text-right font-medium">Liquidity</th>
              <th className="px-3 py-2 text-right font-medium">24h volume</th>
              <th className="px-3 py-2 text-right font-medium">Last trade / share</th>
              <th className="px-4 py-2 text-right font-medium">vs fair</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ t, p }) => (
              <tr key={p.address} className="border-b border-line last:border-0">
                <td className="px-4 py-2">
                  <a className="hover:underline" href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noreferrer">
                    {p.name}
                  </a>
                  <span className="ml-2 text-xs text-muted">{t.issuerName}</span>
                </td>
                <td className="px-3 py-2 text-muted">{p.dex}</td>
                <td className="px-3 py-2 text-right">
                  <Num>{usdValue(p.reserveUsd)}</Num>
                </td>
                <td className="px-3 py-2 text-right">
                  <Num>{usdValue(p.volume24hUsd)}</Num>
                </td>
                <td className="px-3 py-2 text-right">
                  <Num>{price(p.lastTradePerShare)}</Num>
                </td>
                <td className="px-4 py-2 text-right">
                  <Num className="text-muted">
                    {p.counter === "other" ? "cross pair" : p.stale ? "no trades 24h" : bps(p.lastTradePremiumBps)}
                  </Num>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Attribution />
    </Panel>
  );
}

function Venues({ a, t }: { a: AssetSnapshot; t: string }) {
  const asOf = new Date(t);
  const rows = [...a.fair.venues].sort((x, y) => y.openInterestUsd - x.openInterestUsd);
  return (
    <Panel title={`Perpetual futures (${rows.length} venues via CoinGecko)`} aside={<>Used for fair value unless marked</>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Venue</th>
              <th className="px-3 py-2 text-right font-medium">Perp price</th>
              <th className="px-3 py-2 text-right font-medium">Index</th>
              <th className="px-3 py-2 text-right font-medium">Funding</th>
              <th className="px-3 py-2 text-right font-medium">Open interest</th>
              <th className="px-4 py-2 text-right font-medium">Last trade</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v, i) => (
              <tr key={`${v.exchangeId}-${v.symbol}-${i}`} className={`border-b border-line last:border-0 ${v.excluded ? "text-muted" : ""}`}>
                <td className="px-4 py-2">
                  {v.venue} <span className="text-xs text-muted">{v.symbol}</span>
                  {v.excluded ? <span className="ml-2 text-xs text-warn">not used: {exclusionLabel[v.excluded]}</span> : null}
                </td>
                <td className="px-3 py-2 text-right">
                  <Num>{price(v.price)}</Num>
                </td>
                <td className="px-3 py-2 text-right">
                  <Num>{price(v.index)}</Num>
                </td>
                <td className="px-3 py-2 text-right">
                  <Num>{funding(v.fundingRate)}</Num>
                </td>
                <td className="px-3 py-2 text-right">
                  <Num>{usdValue(v.openInterestUsd)}</Num>
                </td>
                <td className="px-4 py-2 text-right">
                  <Num className="text-muted">{v.lastTradedAt ? relativeTime(new Date(v.lastTradedAt * 1000), asOf) : "--"}</Num>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Attribution />
    </Panel>
  );
}
