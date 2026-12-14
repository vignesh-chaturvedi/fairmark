import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { Attribution } from "@/components/attribution";
import { AutoRefresh } from "@/components/auto-refresh";
import { BuyAtFair } from "@/components/buy-at-fair";
import { FairValueChart } from "@/components/fair-value-chart";
import { PremiumChart } from "@/components/premium-chart";
import { ChartSkeleton, FairChartSkeleton, FairValueSkeleton, StockBodySkeleton, StockSkeleton } from "@/components/skeletons";
import { TokenGauge } from "@/components/token-gauge";
import { LEAD_MIN_GAP_BPS, type OpenSummary, type UsOpen } from "@/lib/fair-history";
import { getFairHistory, getPremiumHistory } from "@/lib/server/history";
import { AssetLogo, Num, Panel, PremiumBadge, SessionPill } from "@/components/ui";
import { exclusionLabel, methodLabel, type FairValue } from "@/lib/fair-value";
import { bps, duration, funding, multiplier, pctDelta, price, relativeTime, shortAddress, usdValue } from "@/lib/format";
import type { AssetSnapshot, TokenSnapshot } from "@/lib/snapshot";
import { getAssetSnapshot } from "@/lib/server/data";
import { findAsset, loadUniverse, type UniverseAsset } from "@/lib/universe";

/** One live snapshot per request, shared by the header and the body. */
const assetSnapshot = cache((id: string) => getAssetSnapshot(id));

type SearchParams = PageProps<"/stock/[id]">["searchParams"];

/**
 * How far back the history charts go: `?range=3d`, `?range=7d`, or by default everything
 * recorded (the recorder started on 3 Dec 2026), so earlier US opens stay on the scorecard.
 */
type Range = "3d" | "7d" | "all";
const RANGES: readonly Range[] = ["3d", "7d", "all"];
const RANGE_HOURS: Record<Range, number> = { "3d": 72, "7d": 168, all: 24 * 90 };
const RANGE_LABEL: Record<Range, string> = { "3d": "3D", "7d": "7D", all: "All" };
const parseRange = (v: string | string[] | undefined): Range => (v === "3d" || v === "7d" ? v : "all");

/** "6 days", "40 hours": how much history a chart actually covers. */
const span = (from: number, to: number) => {
  const hours = Math.round((to - from) / 3600_000);
  return hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} hours`;
};

export default function StockPage(props: PageProps<"/stock/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="-my-2 flex min-h-11 items-center self-start text-sm text-muted hover:text-ink">
        ← Market
      </Link>
      <Suspense fallback={<StockSkeleton />}>
        <StockView params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

/** Who the stock is shows at once (from the universe file); live prices stream in behind skeletons. */
async function StockView({ params, searchParams }: { params: PageProps<"/stock/[id]">["params"]; searchParams: SearchParams }) {
  const { id } = await params;
  const u = findAsset(loadUniverse(), id);
  if (!u) notFound();
  return (
    <>
      <section className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <Identity u={u} />
        <Suspense fallback={<FairValueSkeleton />}>
          <FairValueBlock id={id} />
        </Suspense>
      </section>
      <Suspense fallback={<StockBodySkeleton asset={u} />}>
        <StockBody id={id} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function StockBody({ id, searchParams }: { id: string; searchParams: SearchParams }) {
  // Live data with "updated x ago" times: always render at request time.
  await connection();
  const range = parseRange((await searchParams).range);
  const snap = await assetSnapshot(id);
  const a = snap?.assets[0];
  if (!snap || !a) notFound();

  // One colour per comparable token, shared by the gauge and the history chart.
  const colorOf: Record<string, string> = Object.fromEntries(
    a.tokens.filter((t) => t.units?.comparable).map((t, i) => [t.mint, `var(--series-${(i % 5) + 1})`]),
  );

  return (
    <>
      <AutoRefresh seconds={60} />
      <TokenGauge tokens={a.tokens} colorOf={colorOf} quoteSizeUsd={snap.quoteSizeUsd} />
      <Suspense fallback={<FairChartSkeleton />}>
        <FairHistoryPanel rwaId={a.rwaId} range={range} />
      </Suspense>
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col">
          <Suspense fallback={<ChartSkeleton />}>
            <HistoryPanel rwaId={a.rwaId} colorOf={colorOf} range={range} />
          </Suspense>
        </div>
        <div className="min-w-0 flex-[1_1_340px]">
          <BuyAtFair
            rwaId={a.rwaId}
            symbol={a.symbol}
            available={a.fair.value != null && a.tokens.some((t) => t.units?.comparable)}
          />
        </div>
      </div>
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
const etDay = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" });

/** 3D / 7D / All switch for the history charts; both charts follow the same `range`. */
function RangeToggle({ rwaId, range }: { rwaId: string; range: Range }) {
  return (
    <span role="group" aria-label="History range" className="inline-flex rounded-md border border-line p-0.5">
      {RANGES.map((r) => (
        <Link
          key={r}
          href={r === "all" ? `/stock/${rwaId}` : `/stock/${rwaId}?range=${r}`}
          scroll={false}
          replace
          aria-current={r === range ? "true" : undefined}
          className={`num rounded px-2.5 py-1 font-medium ${r === range ? "bg-ink text-panel" : "text-muted hover:text-ink"}`}
        >
          {RANGE_LABEL[r]}
        </Link>
      ))}
    </span>
  );
}

/**
 * Fair value around the clock against the last US close, and how close fair value
 * just before each opening bell came to the price the stock opened at.
 */
async function FairHistoryPanel({ rwaId, range }: { rwaId: string; range: Range }) {
  const h = await getFairHistory(rwaId, RANGE_HOURS[range]);
  const toggle = <RangeToggle rwaId={rwaId} range={range} />;
  if (!h) {
    return (
      <Panel title="Fair value around the clock" aside={toggle}>
        <p className="px-4 py-3 text-sm text-muted">The chart appears once the recorder has a few hours of fair value for this stock.</p>
      </Panel>
    );
  }
  const last = h.points[h.points.length - 1];
  return (
    <Panel title={`Fair value around the clock, last ${span(h.from, h.to)}`} aside={toggle}>
      <div className="flex flex-col gap-4 p-4">
        <p className="max-w-[78ch] text-sm text-muted">
          Prices that only update in US hours sit on the last close while the market is shut. Fair value keeps moving with 24/7 perpetual futures,
          so the shaded gap is the move the next open has to catch up.
          {last.close != null ? (
            <>
              {" "}
              Latest reading: <Num className="font-semibold text-ink">{pctDelta(last.fair / last.close - 1)}</Num> vs the last close of{" "}
              <Num className="text-ink">{price(last.close)}</Num>.
            </>
          ) : null}
        </p>
        <FairValueChart points={h.points} bands={h.bands} from={h.from} to={h.to} opens={h.opens} />
        <OpenScorecard opens={h.opens} summary={h.summary} />
      </div>
      <Attribution also="Fairmark readings every 4 minutes" />
    </Panel>
  );
}

const pctAbs = (bpsValue: number | null) => (bpsValue == null ? "--" : `${(bpsValue / 100).toFixed(2)}%`);

function OpenScorecard({ opens, summary }: { opens: UsOpen[]; summary: OpenSummary }) {
  if (!opens.length) {
    return (
      <p className="border-t border-line pt-4 text-xs text-muted">
        No US open in this window had its close, its open and the minutes before the bell all recorded, so there is nothing to score yet.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">How fair value did at each US open</h3>
      <p className="text-sm text-muted">
        The stock opened a median <Num className="font-semibold text-ink">{pctAbs(summary.gapBps)}</Num> away from its previous close. Fair value
        just before the bell was a median <Num className="font-semibold text-ink">{pctAbs(summary.fairMissBps)}</Num> from the opening price, and
        nearer to it than the close at {summary.fairNearer} of {summary.count} {summary.count === 1 ? "open" : "opens"}.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm" aria-label="Each US open: last close, fair value before the bell and the opening price">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="pb-1.5 font-medium">US open</th>
              <th className="pb-1.5 text-right font-medium">Last close</th>
              <th className="pb-1.5 text-right font-medium">Fair value before the bell</th>
              <th className="pb-1.5 text-right font-medium">Opened at</th>
              <th className="pb-1.5 text-right font-medium">Gap</th>
              <th className="pb-1.5 text-right font-medium">Fair value off by</th>
              <th className="pb-1.5 text-right font-medium">Fair value moved</th>
            </tr>
          </thead>
          <tbody>
            {[...opens].reverse().map((o) => (
              <tr key={o.openT} className="border-t border-line">
                <td className="py-1.5">{etDay.format(o.openT)}</td>
                <td className="py-1.5 text-right" title={`${etWhen.format(o.closeT)} ET`}>
                  <Num>{price(o.close)}</Num>
                </td>
                <td className="py-1.5 text-right" title={`${etWhen.format(o.beforeT)} ET`}>
                  <Num>{price(o.before)}</Num>
                </td>
                <td className="py-1.5 text-right" title={`${etWhen.format(o.openT)} ET`}>
                  <Num>{price(o.open)}</Num>
                </td>
                <td className="py-1.5 text-right">
                  <Num className="font-semibold">{pctDelta(o.gapBps / 1e4)}</Num>
                </td>
                <td className="py-1.5 text-right">
                  <Num>{pctDelta(o.fairMissBps / 1e4)}</Num>
                </td>
                <td className="py-1.5 text-right text-muted">
                  {Math.abs(o.gapBps) < LEAD_MIN_GAP_BPS ? (
                    <span title="Gap under 0.5%">--</span>
                  ) : o.leadT != null ? (
                    <span title={`From ${etWhen.format(o.leadT)} ET`}>
                      <Num>{duration(o.bellT - o.leadT)}</Num> before
                    </span>
                  ) : (
                    "not before the bell"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        All Fairmark readings, every 4 minutes. Last close: the final reading before the closing bell. Opened at: the first reading that reflects the
        opening trades (9:31 ET now that fair value is brought up to date live; 9:42 ET for older readings, which trailed CoinGecko&apos;s ~11-minute
        delay). Before the bell: the last 24/7 fair value recorded before 9:30. Moved: since when fair value had been more than halfway from the close
        to the opening price.
      </p>
    </div>
  );
}

/** Premium vs fair value over the recorder's history, per Solana token. */
async function HistoryPanel({ rwaId, colorOf, range }: { rwaId: string; colorOf: Record<string, string>; range: Range }) {
  const h = await getPremiumHistory(rwaId, RANGE_HOURS[range]);
  if (!h) {
    // This machine has no recorder history for the asset yet.
    return (
      <Panel title="Premium vs fair value" aside={<RangeToggle rwaId={rwaId} range={range} />}>
        <p className="px-4 py-3 text-sm text-muted">History appears once the recorder has a few hours of data for this stock.</p>
      </Panel>
    );
  }
  return (
    <Panel
      title={`Premium vs fair value, last ${span(h.from, h.to)}`}
      aside={
        <span className="flex items-center gap-3">
          Mid of a $1,000 round trip, per share <RangeToggle rwaId={rwaId} range={range} />
        </span>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm" aria-label="Premium summary per token, bps vs fair value">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="pb-1.5 font-medium">Token</th>
                <th className="pb-1.5 text-right font-medium">Latest</th>
                <th className="pb-1.5 text-right font-medium">Regular avg</th>
                <th className="pb-1.5 text-right font-medium">US closed avg</th>
                <th className="pb-1.5 text-right font-medium">Widest</th>
              </tr>
            </thead>
            <tbody>
              {h.series.map((s) => (
                <tr key={s.mint} className="border-t border-line">
                  <td className="py-1.5">
                    <span className="flex items-center gap-2">
                      <span aria-hidden className="inline-block h-0.5 w-4 rounded-full" style={{ background: colorOf[s.mint] ?? "var(--series-1)" }} />
                      <span className="font-semibold">{s.symbol}</span>
                      <span className="text-xs text-muted">{s.issuerName}</span>
                    </span>
                  </td>
                  <td className="py-1.5 text-right">
                    <Num>{bps(s.stats.current).replace(" bps", "")}</Num>
                  </td>
                  <td className="py-1.5 text-right">
                    <Num className="text-muted">{bps(s.stats.regularAvg).replace(" bps", "")}</Num>
                  </td>
                  <td className="py-1.5 text-right">
                    <Num className="text-muted">{bps(s.stats.offHoursAvg).replace(" bps", "")}</Num>
                  </td>
                  <td className="py-1.5 text-right" title={s.stats.widest ? `${etWhen.format(s.stats.widest.t)} ET` : undefined}>
                    <Num className="text-muted">{s.stats.widest ? bps(s.stats.widest.value).replace(" bps", "") : "--"}</Num>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PremiumChart
          series={h.series.map((s) => ({ key: s.mint, label: s.symbol, sublabel: s.issuerName, points: s.points, color: colorOf[s.mint] }))}
          bands={h.bands}
          from={h.from}
          to={h.to}
          legend={false}
        />
        <p className="text-xs text-muted">
          Each quote is compared with fair value for the same moment. Fair value is now brought up to date with live venue prices; older readings
          carried CoinGecko&apos;s consensus from about 11 minutes earlier, so their quotes are matched with the reading about 12 minutes later.
          Quotes taken just as fair value jumped more than 1% are left out, since they could belong to either side of the jump.
        </p>
      </div>
      <Attribution also="executable quotes by Jupiter" />
    </Panel>
  );
}

function Identity({ u }: { u: UniverseAsset }) {
  const n = u.tokens.length;
  return (
    <div className="flex items-center gap-4">
      <AssetLogo src={u.image} alt="" size={52} />
      <div className="flex flex-col gap-1">
        <h1 className="text-5xl leading-none font-bold tracking-tight sm:text-6xl">{u.symbol}</h1>
        <p className="text-muted">
          {u.name} · {n} {n === 1 ? "token" : "tokens"} on Solana
        </p>
      </div>
    </div>
  );
}

/** Fair value per share and how it was derived, live. */
async function FairValueBlock({ id }: { id: string }) {
  await connection();
  const snap = await assetSnapshot(id);
  const a = snap?.assets[0];
  if (!snap || !a) return null;
  const f = a.fair;
  const { session, sessionLabel, nextRegularOpen: nextOpen, t } = snap;
  return (
    <div className="flex flex-col gap-1.5 sm:items-end sm:text-right">
      <span className="text-sm text-muted">Fair value per share</span>
      <Num className="text-5xl leading-none font-semibold tracking-tight">{price(f.value)}</Num>
      {f.value != null ? (
        <span className="text-sm text-muted">
          {f.venuesUsed} venues · middle half{" "}
          <Num>
            {price(f.low)}–{price(f.high)}
          </Num>{" "}
          (<Num>{f.bandBps != null ? bps(f.bandBps).replace("+", "") : "--"}</Num> wide)
        </span>
      ) : (
        <span className="text-sm text-muted">No perpetual futures trade on this asset yet.</span>
      )}
      <Freshness fair={f} at={Date.parse(t) / 1000} />
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted sm:justify-end">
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
      </span>
    </div>
  );
}

/** How current fair value is: the age of CoinGecko's consensus and the live move that brought it up to date. */
function Freshness({ fair, at }: { fair: FairValue; at: number }) {
  if (fair.value == null || fair.dataAt == null) return null;
  const age = duration((at - fair.dataAt) * 1000);
  if (!fair.live) {
    return <span className="text-sm text-muted">CoinGecko&apos;s consensus from {age} ago; no live venue price to bring it up to date</span>;
  }
  const n = fair.live.venues.length;
  return (
    <span className="text-sm text-muted" title={fair.live.venues.map((v) => `${v.venue} ${pctDelta(v.move - 1)}`).join(" · ")}>
      Up to date: CoinGecko&apos;s consensus from <Num>{age}</Num> ago, moved <Num className="text-ink">{pctDelta(fair.live.factor - 1)}</Num> since by
      live prices on {n} {n === 1 ? "venue" : "venues"}
    </span>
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
  const liveBy = new Map((a.fair.live?.venues ?? []).map((x) => [`${x.exchangeId}|${x.symbol}`, x]));
  return (
    <Panel title={`Perpetual futures (${rows.length} venues via CoinGecko)`} aside={<>Used for fair value unless marked</>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[880px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Venue</th>
              <th className="px-3 py-2 text-right font-medium">Perp price</th>
              <th className="px-3 py-2 text-right font-medium">Live now</th>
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
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <LiveCell move={liveBy.get(`${v.exchangeId}|${v.symbol}`)} />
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
      <p className="border-t border-line px-4 py-2 text-xs text-muted">
        CoinGecko&apos;s tickers are about 11 minutes old (see Last trade), so fair value is brought up to date by the median move since then of
        the venues&apos; own live prices (Live now: OKX, Gate, Bitget and MEXC public APIs; Binance and Bybit don&apos;t serve our US server).
      </p>
      <Attribution also="live prices from OKX, Gate, Bitget and MEXC" />
    </Panel>
  );
}

function LiveCell({ move }: { move: NonNullable<FairValue["live"]>["venues"][number] | undefined }) {
  if (!move) return <span className="text-muted">--</span>;
  return (
    <>
      <Num>{price(move.now)}</Num> <Num className="text-xs text-muted">{pctDelta(move.move - 1)}</Num>
    </>
  );
}
