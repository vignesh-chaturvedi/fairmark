import type { CSSProperties, ReactNode } from "react";
import type { UniverseAsset, UniverseToken } from "@/lib/universe";
import { unitInfo } from "@/lib/units";
import { BoardHeadline } from "./board-hero";
import { LoadingStatus } from "./loading-status";
import { Panel } from "./ui";

/** A shimmering placeholder block; `delay` staggers the sweep across neighbours. */
export function Skeleton({ className = "", delay = 0 }: { className?: string; delay?: number }) {
  return <span aria-hidden className={`skeleton block ${className}`} style={stagger(delay)} />;
}

function stagger(ms: number): CSSProperties | undefined {
  return ms ? ({ "--skeleton-delay": `${ms}ms` } as CSSProperties) : undefined;
}

/** Token symbol as wallets show it (universe symbols are lower case). */
function tokenLabel(t: UniverseToken): string {
  return t.issuerName === "xStocks" && /x$/i.test(t.symbol) ? `${t.symbol.slice(0, -1).toUpperCase()}x` : t.symbol.toUpperCase();
}

/** Footprint of the board's map tiles, mirroring MarketMap's sizes. */
const TILE_SPANS = [
  ...Array(2).fill("col-span-2 row-span-3 sm:row-span-4"),
  ...Array(4).fill("col-span-2 row-span-2"),
  ...Array(18).fill("row-span-2"),
  ...Array(12).fill(""),
];

/** The board while its snapshot loads: the real headline, then placeholders shaped like the hero and the map. */
export function BoardSkeleton() {
  return (
    <>
      <section className="flex flex-col gap-6">
        <LoadingStatus
          steps={[
            "Reading every perpetual future on each stock via CoinGecko…",
            "Reading dividend multipliers from each Solana mint…",
            "Pricing each token against fair value…",
          ]}
        />
        <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
          <BoardHeadline />
          <div aria-hidden className="flex w-full max-w-sm flex-col gap-3 rounded-xl border border-line bg-panel p-4">
            <span className="text-xs text-muted">How Solana prices them right now</span>
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-3 w-full" delay={120} />
            <Skeleton className="h-3 w-2/3" delay={240} />
          </div>
        </div>
        <div aria-hidden className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl border border-line bg-panel px-4 py-3">
              <Skeleton className="h-8 w-24" delay={i * 120} />
              <Skeleton className="h-4 w-3/4" delay={i * 120} />
            </div>
          ))}
        </div>
      </section>
      <div aria-hidden className="grid grid-flow-dense auto-rows-[52px] grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1.5">
        {TILE_SPANS.map((span, i) => (
          <span key={i} className={`skeleton rounded-lg ${span}`} style={stagger((i % 6) * 80)} />
        ))}
      </div>
    </>
  );
}

/** The right half of the stock header: fair value and how it was derived. */
export function FairValueSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2 sm:items-end">
      <span className="text-sm text-muted">Fair value per share</span>
      <Skeleton className="h-12 w-56" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <Skeleton className="h-4 w-80 max-w-full" />
    </div>
  );
}

function PanelBody({ children }: { children: ReactNode }) {
  return (
    <div aria-hidden className="flex flex-col gap-3 px-4 py-4">
      {children}
    </div>
  );
}

/** Premium history panel while the recorder history loads. */
/** The fair value vs last close chart and its open scorecard. */
export function FairChartSkeleton() {
  return (
    <Panel title="Fair value around the clock">
      <PanelBody>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="mt-2 h-64 w-full" delay={120} />
        <Skeleton className="mt-2 h-4 w-1/2" delay={240} />
        <Skeleton className="h-16 w-full" delay={360} />
      </PanelBody>
    </Panel>
  );
}

export function ChartSkeleton() {
  return (
    <Panel title="Premium vs fair value">
      <PanelBody>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="mt-2 h-56 w-full" />
      </PanelBody>
    </Panel>
  );
}

/** Everything under the stock header, laid out like the real page, with the asset's own token names. */
export function StockBodySkeleton({ asset }: { asset: UniverseAsset }) {
  const tokens = asset.tokens.filter((t) => unitInfo(asset, t).comparable);
  const shown = tokens.length ? tokens : asset.tokens;
  return (
    <>
      <LoadingStatus
        steps={[
          `Reading every perpetual future on ${asset.symbol} via CoinGecko…`,
          "Reading each mint's dividend multiplier on Solana…",
          `Quoting a $1,000 buy and sell for ${shown.length === 1 ? "its token" : `each of its ${shown.length} tokens`} on Jupiter…`,
        ]}
      />
      <Panel title="Where each token trades against fair value">
        <div className="grid grid-cols-1 items-center gap-x-5 gap-y-2 px-4 py-4 sm:grid-cols-[minmax(110px,170px)_minmax(0,1fr)] sm:gap-y-3">
          {shown.map((t, i) => (
            <div key={t.mint} className="contents">
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="font-semibold">{tokenLabel(t)}</span>
                <span className="truncate text-xs text-muted">{t.issuerName}</span>
              </span>
              <Skeleton className="h-9 w-full" delay={i * 120} />
            </div>
          ))}
        </div>
      </Panel>
      <FairChartSkeleton />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col">
          <ChartSkeleton />
        </div>
        <div className="min-w-0 flex-[1_1_340px]">
          <Panel title="Buy at fair">
            <PanelBody>
              <div className="flex flex-wrap gap-3">
                <Skeleton className="h-11 w-32" />
                <Skeleton className="h-11 w-48" />
              </div>
              <Skeleton className="h-11 w-28" />
              <Skeleton className="mt-2 h-12 w-full" />
            </PanelBody>
          </Panel>
        </div>
      </div>
    </>
  );
}

/** Before the stock is even known (a few milliseconds): header and body placeholders. */
export function StockSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="flex items-center gap-4">
          <Skeleton className="size-[52px] rounded-full" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12 w-40" />
            <Skeleton className="h-4 w-48" />
          </div>
        </div>
        <FairValueSkeleton />
      </div>
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}

/** Holdings table while CoinGecko wallet data and Jupiter exit quotes load. */
export function HoldingsSkeleton() {
  return (
    <>
      <LoadingStatus
        steps={[
          "Reading the wallet's token balances via CoinGecko…",
          "Valuing each stock token at its 24/7 fair value…",
          "Quoting a full exit for each position on Jupiter…",
        ]}
      />
      <Panel title="Holdings">
        <PanelBody>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-4">
              <Skeleton className="size-7 rounded-full" delay={i * 120} />
              <Skeleton className="h-4 flex-1" delay={i * 120} />
              <Skeleton className="h-4 w-24" delay={i * 120} />
            </div>
          ))}
        </PanelBody>
      </Panel>
    </>
  );
}

/** Kamino loans while obligations load. */
export function LoansSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <LoadingStatus steps={["Checking Kamino loans backed by stock tokens…", "Re-marking each loan's collateral at fair value…"]} every={2000} />
      <Skeleton className="h-28 w-full rounded-xl" />
    </div>
  );
}
