import Link from "next/link";
import { boardQuote, type BoardQuote } from "@/lib/board";
import { bps, premiumVerdict, usdValue } from "@/lib/format";
import { HEAT_LEGEND, HEAT_STEPS, heat } from "@/lib/heat";
import type { AssetSnapshot } from "@/lib/snapshot";

type Size = "xl" | "lg" | "md" | "sm";

/** Grid footprint per size, on 52px rows: xl 2x4, lg 2x2, md 1x2, sm 1x1. */
const SPAN: Record<Size, string> = { xl: "col-span-2 row-span-3 sm:row-span-4", lg: "col-span-2 row-span-2", md: "row-span-2", sm: "" };
const PAD: Record<Size, string> = { xl: "p-4", lg: "p-3", md: "p-2.5", sm: "px-2.5 py-1.5" };
const sizeFor = (rank: number): Size => (rank < 2 ? "xl" : rank < 6 ? "lg" : rank < 24 ? "md" : "sm");

/** Every priced stock as a tile: size by Solana liquidity, colour by its cheapest token's premium over fair value. */
export function MarketMap({ assets }: { assets: AssetSnapshot[] }) {
  const tiles = assets
    .filter((a) => a.fair.value != null)
    .map((a) => ({ a, q: boardQuote(a) }))
    .filter((x): x is { a: AssetSnapshot; q: BoardQuote } => x.q?.premiumBps != null);
  return (
    <section
      aria-label="Market map: one tile per stock"
      className="grid grid-flow-dense auto-rows-[52px] grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1.5"
    >
      {tiles.map(({ a, q }, i) => (
        <Tile key={a.rwaId} a={a} q={q} size={sizeFor(i)} />
      ))}
    </section>
  );
}

/** Number colour on a muted tile: the sign still reads, without a fill claiming an executable price. */
const TONE_TEXT = { cheap: "var(--cheap)", rich: "var(--rich)", fair: "var(--text)", none: "var(--muted)" } as const;

function Tile({ a, q, size }: { a: AssetSnapshot; q: BoardQuote; size: Size }) {
  // Only executable quotes get a heat fill; last trades are often stale, so they stay muted.
  const h = q.indicative ? { bg: "var(--panel-2)", fg: "var(--text)", tone: heat(q.premiumBps).tone } : heat(q.premiumBps);
  const numColor = q.indicative ? { color: TONE_TEXT[h.tone] } : undefined;
  const verdict = premiumVerdict(q.premiumBps).label;
  const short = `${q.indicative ? "~" : ""}${bps(q.premiumBps).replace(" bps", "")}`;
  const liq = usdValue(a.liquidityUsd);
  const label =
    `${a.symbol}, ${a.name}: cheapest Solana token ${q.token.symbol} (${q.token.issuerName}) ` +
    `${bps(q.premiumBps)} vs fair value${q.indicative ? ", last trade, not executable" : ""}; liquidity ${liq}`;

  return (
    <Link
      href={`/stock/${a.rwaId}`}
      title={label}
      aria-label={label}
      className={`${SPAN[size]} ${PAD[size]} flex min-w-0 overflow-hidden rounded-lg transition-[filter] duration-150 hover:brightness-[0.95] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
        size === "sm" ? "flex-row items-center justify-between gap-2" : "flex-col justify-between"
      } ${q.indicative ? "border border-dashed border-[#b8c0cc]" : ""}`}
      style={{ background: h.bg, color: h.fg }}
    >
      {size === "xl" ? (
        <>
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-4xl font-bold leading-none tracking-tight">{a.symbol}</span>
            <span className="truncate text-sm opacity-85">{a.name}</span>
          </span>
          <span className="flex items-end justify-between gap-2">
            <span className="num text-2xl font-semibold" style={numColor}>
              {short}
              <span className="ml-1 text-sm font-normal opacity-85">bps</span>
            </span>
            <span className="flex flex-col items-end text-xs leading-snug opacity-85">
              <span>{verdict}</span>
              <span className="num">{liq}</span>
            </span>
          </span>
        </>
      ) : size === "lg" ? (
        <>
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-2xl font-bold leading-none tracking-tight">{a.symbol}</span>
            <span className="num text-lg font-semibold" style={numColor}>
              {short}
            </span>
          </span>
          <span className="flex justify-between gap-2 text-xs opacity-85">
            <span className="truncate">{a.name}</span>
            <span className="num">{liq}</span>
          </span>
        </>
      ) : size === "md" ? (
        <>
          <span className="truncate text-base font-bold leading-tight">{a.symbol}</span>
          <span className="flex items-baseline justify-between gap-1">
            <span className="num text-sm font-semibold" style={numColor}>
              {short}
            </span>
            <span className="num text-[11px] opacity-85">{liq}</span>
          </span>
        </>
      ) : (
        <>
          <span className="truncate text-sm font-semibold">{a.symbol}</span>
          <span className="num text-xs font-medium" style={numColor}>
            {short}
          </span>
        </>
      )}
    </Link>
  );
}

const edge = (b: number) => (b > 0 ? `+${b}` : `−${-b}`);

/** The map's colour key, cheapest to richest, with the step edges in bps. */
export function HeatLegend() {
  const edges = [-HEAT_STEPS[2], -HEAT_STEPS[1], -HEAT_STEPS[0], HEAT_STEPS[0], HEAT_STEPS[1], HEAT_STEPS[2]];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-xs text-muted">
        <span>Cheap</span>
        <span>Fair</span>
        <span>Rich</span>
      </div>
      <div aria-hidden className="grid grid-cols-7 gap-0.5 overflow-hidden rounded">
        {HEAT_LEGEND.map((s) => (
          <span key={s.label} className="h-3" style={{ background: s.bg }} />
        ))}
      </div>
      <div aria-hidden className="relative h-4 text-[11px] text-muted">
        {edges.map((b, i) => (
          <span key={b} className="num absolute -translate-x-1/2" style={{ left: `${((i + 1) / 7) * 100}%` }}>
            {edge(b)}
          </span>
        ))}
      </div>
      <p className="sr-only">
        Colour shows the cheapest token&apos;s premium over fair value in basis points: blue below −{HEAT_STEPS[0]} (cheap), neutral within ±
        {HEAT_STEPS[0]} (fair), orange above +{HEAT_STEPS[0]} (rich), darker beyond {HEAT_STEPS[1]} and {HEAT_STEPS[2]}.
      </p>
    </div>
  );
}
