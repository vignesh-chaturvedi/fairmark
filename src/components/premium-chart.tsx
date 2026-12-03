"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Band, HistoryPoint } from "@/lib/history";

export interface ChartSeries {
  key: string;
  label: string;
  sublabel: string;
  points: HistoryPoint[];
  /** CSS colour; defaults to the series palette by position. */
  color?: string;
}

const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)"];
const HEIGHT = 260;
const M = { top: 12, bottom: 40, left: 56 };
const STRIP = { gap: 8, h: 5 };
const TIP_W = 196;

const etParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  day: "numeric",
  hour: "numeric",
  hourCycle: "h23",
});
const etHover = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function etClock(t: number): { weekday: string; day: string; hour: number } {
  const p: Record<string, string> = {};
  for (const part of etParts.formatToParts(t)) p[part.type] = part.value;
  return { weekday: p.weekday, day: p.day, hour: Number(p.hour) % 24 };
}

/** "Wed 2" at New York midnight, "6 AM" or "6 PM" otherwise. */
function tickLabel(t: number): string {
  const { weekday, day, hour } = etClock(t);
  return hour === 0 ? `${weekday} ${day}` : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
}

const fmt = (v: number | null) => (v == null ? "--" : `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(1)} bps`);

function niceStep(range: number, target = 4): number {
  const raw = Math.max(range, 1) / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p;
}

/**
 * Premium vs fair value over time, one 2px line per Solana token. Above the fair
 * line is tinted rich, below it cheap; the strip under the axis marks when the US
 * market was closed and fair value came from 24/7 perps.
 */
export function PremiumChart({
  series,
  bands,
  from,
  to,
  legend = true,
}: {
  series: ChartSeries[];
  bands: Band[];
  from: number;
  to: number;
  /** Set false when the page already names each series with its colour (e.g. a summary table). */
  legend?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const colors = useMemo(() => series.map((s, i) => s.color ?? SERIES[i % SERIES.length]), [series]);
  const times = useMemo(() => series[0]?.points.map((p) => p.t) ?? [], [series]);
  const ends = useMemo(() => series.map((s) => [...s.points].reverse().find((p) => p.mid != null) ?? null), [series]);

  const geo = useMemo(() => {
    const vals = series.flatMap((s) => s.points.map((p) => p.mid)).filter((v): v is number => v != null);
    const lo = Math.min(0, ...vals);
    const hi = Math.max(0, ...vals);
    const pad = Math.max(2, (hi - lo) * 0.08);
    const step = niceStep(hi - lo + 2 * pad);
    const y0 = Math.floor((lo - pad) / step) * step;
    const y1 = Math.ceil((hi + pad) / step) * step;
    const plotBottom = HEIGHT - M.bottom;
    const innerH = plotBottom - M.top;
    const y = (v: number) => M.top + (1 - (v - y0) / (y1 - y0)) * innerH;
    const yTicks: number[] = [];
    for (let v = y0; v <= y1 + 1e-9; v += step) yTicks.push(Math.round(v * 1000) / 1000);

    // Direct end labels only when there is room and they don't crowd each other; the legend always carries identity.
    const endYs = ends.map((e) => (e?.mid != null ? y(e.mid) : null));
    const labels = ends.map((e, i) => (e?.mid != null ? `${series[i].label} ${fmt(e.mid)}` : ""));
    const labelEnds =
      width >= 480 &&
      series.length <= 3 &&
      endYs.every((a, i) => endYs.every((b, j) => i === j || a == null || b == null || Math.abs(a - b) >= 14));
    const right = labelEnds ? Math.ceil(Math.max(...labels.map((l) => l.length)) * 6.7 + 16) : 16;

    const innerW = width - M.left - right;
    const x = (t: number) => M.left + ((t - from) / Math.max(1, to - from)) * innerW;
    // X ticks at New York midnight, or every 6 hours on short ranges; none hugging the plot edges.
    const xTicks: number[] = [];
    const every = to - from > 36 * 3600_000 ? 24 : 6;
    for (let t = Math.ceil(from / 3600_000) * 3600_000; t <= to; t += 3600_000) {
      const px = x(t);
      if (etClock(t).hour % every === 0 && px > M.left + 18 && px < M.left + innerW - 18) xTicks.push(t);
    }
    return { x, y, yTicks, xTicks, innerW, plotBottom, labelEnds, labels };
  }, [series, ends, width, from, to]);

  const path = (pts: HistoryPoint[]) => {
    let d = "";
    let pen = false;
    for (const p of pts) {
      if (p.mid == null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${geo.x(p.t).toFixed(1)},${geo.y(p.mid).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  const nearest = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left;
    let best = 0;
    let bestD = Infinity;
    times.forEach((t, i) => {
      const d = Math.abs(geo.x(t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const onMove = (e: PointerEvent<SVGRectElement>) => setHover(nearest(e.clientX, e.currentTarget.ownerSVGElement!.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? times.length) - 1));
    if (e.key === "ArrowRight") setHover((h) => Math.min(times.length - 1, (h ?? -1) + 1));
    if (e.key === "Escape") setHover(null);
  };
  const hoverT = hover != null ? times[hover] : null;
  const hoverX = hoverT != null ? geo.x(hoverT) : 0;
  const hoverOff = hoverT != null && bands.some((b) => hoverT >= b.start && hoverT <= b.end);
  const zeroY = geo.y(0);
  const stripY = geo.plotBottom + STRIP.gap;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {legend && series.length > 1
          ? series.map((s, i) => (
              <span key={s.key} className="flex items-center gap-1.5">
                <svg width="16" height="8" aria-hidden>
                  <line x1="0" y1="4" x2="16" y2="4" stroke={colors[i]} strokeWidth="2" strokeLinecap="round" />
                </svg>
                <span className="text-ink">{s.label}</span> {s.sublabel}
              </span>
            ))
          : null}
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-[5px] w-4 rounded-full" style={{ background: "var(--band)" }} />
          US market closed: fair value from 24/7 perps
        </span>
      </div>

      <div ref={wrap} className="relative w-full">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Premium of each Solana token over fair value, in basis points. ${series.map((s, i) => `${s.label} latest ${fmt(ends[i]?.mid ?? null)}`).join(", ")}`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          className="block rounded outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          <rect x={M.left} y={M.top} width={geo.innerW} height={Math.max(0, zeroY - M.top)} fill="var(--rich-tint)" />
          <rect x={M.left} y={zeroY} width={geo.innerW} height={Math.max(0, geo.plotBottom - zeroY)} fill="var(--cheap-tint)" />
          {geo.yTicks.map((v) =>
            v === 0 ? null : (
              <g key={v}>
                <line x1={M.left} x2={M.left + geo.innerW} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--grid)" strokeWidth="1" />
                <text x={M.left - 8} y={geo.y(v) + 4} textAnchor="end" className="num" fontSize="11" fill="var(--muted)">
                  {`${v > 0 ? "+" : ""}${v}`}
                </text>
              </g>
            ),
          )}
          <line x1={M.left} x2={M.left + geo.innerW} y1={zeroY} y2={zeroY} stroke="var(--text)" strokeWidth="1" strokeDasharray="3 4" />
          <text x={M.left - 8} y={zeroY + 4} textAnchor="end" fontSize="11" fontWeight="600" fill="var(--text)">
            fair
          </text>
          <text x={M.left + 8} y={M.top + 14} fontSize="11" fill="var(--rich)">
            rich ↑
          </text>
          <text x={M.left + 8} y={geo.plotBottom - 7} fontSize="11" fill="var(--cheap)">
            cheap ↓
          </text>

          <rect x={M.left} y={stripY} width={geo.innerW} height={STRIP.h} rx={STRIP.h / 2} fill="var(--grid)" />
          {bands.map((b) => {
            const x0 = geo.x(Math.max(b.start, from));
            const x1 = geo.x(Math.min(b.end, to));
            return x1 > x0 ? <rect key={b.start} x={x0} y={stripY} width={x1 - x0} height={STRIP.h} rx={STRIP.h / 2} fill="var(--band)" /> : null;
          })}
          {geo.xTicks.map((t) => (
            <text key={t} x={geo.x(t)} y={HEIGHT - 6} textAnchor="middle" fontSize="11" fill="var(--muted)">
              {tickLabel(t)}
            </text>
          ))}

          {series.map((s, i) => (
            <path key={s.key} d={path(s.points)} fill="none" stroke={colors[i]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {ends.map((e, i) =>
            e?.mid != null ? (
              <g key={series[i].key}>
                <circle cx={geo.x(e.t)} cy={geo.y(e.mid)} r="4" fill={colors[i]} stroke="var(--panel)" strokeWidth="2" />
                {geo.labelEnds ? (
                  <text x={geo.x(e.t) + 9} y={geo.y(e.mid) + 4} fontSize="11" fill="var(--text)" className="num">
                    {geo.labels[i]}
                  </text>
                ) : null}
              </g>
            ) : null,
          )}
          {hoverT != null ? (
            <g>
              <line x1={hoverX} x2={hoverX} y1={M.top} y2={geo.plotBottom} stroke="var(--muted)" strokeWidth="1" />
              {series.map((s, i) => {
                const v = s.points[hover!]?.mid;
                return v != null ? <circle key={s.key} cx={hoverX} cy={geo.y(v)} r="4" fill={colors[i]} stroke="var(--panel)" strokeWidth="2" /> : null;
              })}
            </g>
          ) : null}
          <rect
            x={M.left}
            y={M.top}
            width={geo.innerW}
            height={geo.plotBottom - M.top}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hover != null && hoverT != null ? (
          <div
            className="pointer-events-none absolute top-2 z-10 rounded-lg border border-line bg-panel px-3 py-2 text-xs shadow-lg"
            style={{ width: TIP_W, left: hoverX + 12 + TIP_W > width ? Math.max(0, hoverX - 12 - TIP_W) : hoverX + 12 }}
          >
            <div className="text-muted">{etHover.format(hoverT)} ET</div>
            <div className="mb-1 text-muted">{hoverOff ? "US market closed" : "Regular session"}</div>
            {series.map((s, i) => (
              <div key={s.key} className="flex items-center gap-2">
                <svg width="12" height="6" aria-hidden>
                  <line x1="0" y1="3" x2="12" y2="3" stroke={colors[i]} strokeWidth="2" strokeLinecap="round" />
                </svg>
                <span className="num font-semibold text-ink">{fmt(s.points[hover]?.mid ?? null)}</span>
                <span className="text-muted">{s.label}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <details className="text-xs text-muted">
        <summary className="cursor-pointer select-none">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr>
              <th className="py-1 font-medium">Time (ET)</th>
              {series.map((s) => (
                <th key={s.key} className="py-1 text-right font-medium">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times
              .map((t, i) => ({ t, i }))
              .filter((_, k, arr) => k % Math.max(1, Math.floor(arr.length / 24)) === 0)
              .map(({ t, i }) => (
                <tr key={t}>
                  <td className="py-0.5">{etHover.format(t)}</td>
                  {series.map((s) => (
                    <td key={s.key} className="num py-0.5 text-right">
                      {fmt(s.points[i]?.mid ?? null)}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
