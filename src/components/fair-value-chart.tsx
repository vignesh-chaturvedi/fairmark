"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { OUTAGE_MS, type FairPoint, type UsOpen } from "@/lib/fair-history";
import { duration, pctDelta, price } from "@/lib/format";
import type { Band } from "@/lib/history";
import { sessionLabel } from "@/lib/market-hours";
import { etHover, niceStep, tickLabel, timeTicks } from "./chart-utils";

const HEIGHT = 280;
const M = { top: 16, bottom: 40 };
const STRIP = { gap: 8, h: 5 };
const TIP_W = 220;
/** Only a gap this size or bigger gets a written callout on the chart. */
const CALLOUT_MIN_GAP_BPS = 100;

/** "$410", "$1.70": a price tick with just enough decimals for the step. */
function axisPrice(v: number, step: number): string {
  const d = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

/** A run of US-closed readings that share one recorded close (index range, inclusive). */
interface Stretch {
  i0: number;
  i1: number;
  close: number;
}

function stretchesOf(points: readonly FairPoint[]): Stretch[] {
  const out: Stretch[] = [];
  let i0 = -1;
  for (let i = 0; i <= points.length; i++) {
    const p = points[i];
    const continues = p != null && i0 >= 0 && p.close === points[i0].close && p.t - points[i - 1].t <= OUTAGE_MS;
    if (i0 >= 0 && !continues) {
      out.push({ i0, i1: i - 1, close: points[i0].close! });
      i0 = -1;
    }
    if (p?.close != null && i0 < 0) i0 = i;
  }
  return out;
}

/**
 * Fair value per share around the clock (solid ink line) against the last US close
 * (dashed), which is what a price that only updates in US hours shows while the
 * market is shut. The shading between them is the move the next open has to catch
 * up; at each open a short line marks the jump from the close to the opening price.
 */
export function FairValueChart({ points, bands, from, to, opens }: { points: FairPoint[]; bands: Band[]; from: number; to: number; opens: UsOpen[] }) {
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

  const last = points[points.length - 1];
  const stretches = useMemo(() => stretchesOf(points), [points]);
  const shownOpens = useMemo(() => opens.filter((o) => o.openT >= from && o.openT <= to), [opens, from, to]);

  const geo = useMemo(() => {
    const vals = points.flatMap((p) => (p.close != null ? [p.fair, p.close] : [p.fair]));
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = Math.max((hi - lo) * 0.08, hi * 0.002);
    const step = niceStep(hi - lo + 2 * pad);
    const y0 = Math.floor((lo - pad) / step) * step;
    const y1 = Math.ceil((hi + pad) / step) * step;
    const yTicks: number[] = [];
    for (let v = y0; v <= y1 + step * 1e-6; v += step) yTicks.push(v);
    const tickText = yTicks.map((v) => axisPrice(v, step));
    const left = Math.max(44, Math.ceil(Math.max(...tickText.map((s) => s.length)) * 6.6) + 14);

    const plotBottom = HEIGHT - M.bottom;
    const y = (v: number) => M.top + (1 - (v - y0) / (y1 - y0)) * (plotBottom - M.top);

    // Direct end labels when there's room; the legend always carries identity.
    const ends = [{ key: "fair", text: `fair ${price(last.fair)}`, v: last.fair }];
    if (last.close != null) ends.push({ key: "close", text: `close ${price(last.close)}`, v: last.close });
    const labelEnds = width >= 480;
    const right = labelEnds ? Math.ceil(Math.max(...ends.map((e) => e.text.length)) * 6.7 + 16) : 16;
    const endYs = ends.map((e) => y(e.v));
    if (endYs.length === 2 && Math.abs(endYs[0] - endYs[1]) < 14) {
      const mid = (endYs[0] + endYs[1]) / 2;
      const upper = endYs[0] <= endYs[1] ? 0 : 1;
      endYs[upper] = mid - 7;
      endYs[1 - upper] = mid + 7;
    }

    const innerW = width - left - right;
    const x = (t: number) => left + ((t - from) / Math.max(1, to - from)) * innerW;
    return { x, y, yTicks, tickText, left, innerW, plotBottom, ends, endYs, labelEnds, xTicks: timeTicks(from, to, x, left, innerW) };
  }, [points, last, width, from, to]);

  const fairPath = useMemo(() => {
    let d = "";
    points.forEach((p, i) => {
      const lift = i === 0 || p.t - points[i - 1].t > OUTAGE_MS;
      d += `${lift ? "M" : "L"}${geo.x(p.t).toFixed(1)},${geo.y(p.fair).toFixed(1)}`;
    });
    return d;
  }, [points, geo]);

  // The biggest opening gap in view gets a written callout.
  const callout = useMemo(() => {
    const o = [...shownOpens].sort((a, b) => Math.abs(b.gapBps) - Math.abs(a.gapBps))[0];
    if (!o || Math.abs(o.gapBps) < CALLOUT_MIN_GAP_BPS || width < 520) return null;
    const lines = [`Opened ${pctDelta(o.gapBps / 1e4)} vs the close`];
    if (o.leadT != null) lines.push(`fair value moved ${duration(o.bellT - o.leadT)} before the bell`);
    const px = geo.x(o.openT);
    const py = geo.y(o.open);
    const textW = Math.max(...lines.map((l) => l.length)) * 6.4;
    const toLeft = px + 12 + textW > geo.left + geo.innerW;
    const blockH = (lines.length - 1) * 14;
    // Clear of both lines across the text's width, not just at the open, so later days don't run through it.
    const x0 = toLeft ? px - 12 - textW : px + 12;
    const ys = [py];
    for (const p of points) {
      const xp = geo.x(p.t);
      if (xp < x0 || xp > x0 + textW) continue;
      ys.push(geo.y(p.fair));
      if (p.close != null) ys.push(geo.y(p.close));
    }
    // Baselines: 11px font, so a line's text spans about baseline-11 to baseline+3.
    const below = Math.max(...ys) + 16;
    const above = Math.min(...ys) - 7 - blockH;
    const fitsBelow = below + blockH + 3 <= geo.plotBottom - 2;
    const fitsAbove = above - 11 >= M.top;
    // Away from the close: under the open after a drop, above it after a jump, if it fits; else the other side.
    const drop = o.gapBps < 0;
    let ty: number;
    if (drop ? fitsBelow : fitsAbove) ty = drop ? below : above;
    else if (drop ? fitsAbove : fitsBelow) ty = drop ? above : below;
    else {
      // No clear space: next to the open marker, kept inside the plot.
      ty = drop ? py + 20 : py - 14 - blockH;
      if (ty + blockH > geo.plotBottom - 6) ty = py - 14 - blockH;
      if (ty < M.top + 10) ty = py + 20;
    }
    return { lines, x: toLeft ? px - 12 : px + 12, y: ty, anchor: toLeft ? ("end" as const) : ("start" as const) };
  }, [shownOpens, geo, width, points]);

  const nearest = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left;
    let best = 0;
    let bestD = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(geo.x(p.t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const onMove = (e: PointerEvent<SVGRectElement>) => setHover(nearest(e.clientX, e.currentTarget.ownerSVGElement!.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? points.length) - 1));
    if (e.key === "ArrowRight") setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1));
    if (e.key === "Escape") setHover(null);
  };
  const hp = hover != null ? points[hover] : null;
  const hoverX = hp ? geo.x(hp.t) : 0;
  const stripY = geo.plotBottom + STRIP.gap;
  const since = (p: FairPoint) => (p.close != null ? pctDelta(p.fair / p.close - 1) : null);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden>
            <line x1="0" y1="4" x2="16" y2="4" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span className="text-ink">Fair value</span> 24/7
        </span>
        <span className="flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden>
            <line x1="0" y1="4" x2="16" y2="4" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 3" />
          </svg>
          <span className="text-ink">Last US close</span> held while the market is shut
        </span>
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
          aria-label={`Fair value per share from ${price(points[0].fair)} to ${price(last.fair)}${last.close != null ? `, ${since(last)} since the last US close of ${price(last.close)}` : ""}.`}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          className="block rounded outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          {geo.yTicks.map((v, i) => (
            <g key={v}>
              <line x1={geo.left} x2={geo.left + geo.innerW} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--grid)" strokeWidth="1" />
              <text x={geo.left - 8} y={geo.y(v) + 4} textAnchor="end" className="num" fontSize="11" fill="var(--muted)">
                {geo.tickText[i]}
              </text>
            </g>
          ))}

          <rect x={geo.left} y={stripY} width={geo.innerW} height={STRIP.h} rx={STRIP.h / 2} fill="var(--grid)" />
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

          {stretches.map((s) => {
            if (s.i1 <= s.i0) return null;
            const a = points[s.i0];
            const b = points[s.i1];
            let d = "";
            for (let i = s.i0; i <= s.i1; i++) d += `${i === s.i0 ? "M" : "L"}${geo.x(points[i].t).toFixed(1)},${geo.y(points[i].fair).toFixed(1)}`;
            d += `L${geo.x(b.t).toFixed(1)},${geo.y(s.close).toFixed(1)}L${geo.x(a.t).toFixed(1)},${geo.y(s.close).toFixed(1)}Z`;
            return (
              <g key={a.t}>
                <path d={d} fill="var(--band)" fillOpacity="0.3" />
                <line x1={geo.x(a.t)} x2={geo.x(b.t)} y1={geo.y(s.close)} y2={geo.y(s.close)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 3" />
              </g>
            );
          })}

          {shownOpens.map((o) => (
            <line key={o.openT} x1={geo.x(o.openT)} x2={geo.x(o.openT)} y1={geo.y(o.close)} y2={geo.y(o.open)} stroke="var(--muted)" strokeWidth="1.5" />
          ))}
          <path d={fairPath} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {shownOpens.map((o) => (
            <circle key={o.openT} cx={geo.x(o.openT)} cy={geo.y(o.open)} r="4" fill="var(--text)" stroke="var(--panel)" strokeWidth="2" />
          ))}
          {callout ? (
            <text x={callout.x} y={callout.y} textAnchor={callout.anchor} fontSize="11" stroke="var(--panel)" strokeWidth="4" paintOrder="stroke" strokeLinejoin="round">
              {callout.lines.map((l, i) => (
                <tspan key={l} x={callout.x} dy={i === 0 ? 0 : 14} fill={i === 0 ? "var(--text)" : "var(--muted)"} fontWeight={i === 0 ? 600 : 400}>
                  {l}
                </tspan>
              ))}
            </text>
          ) : null}

          <circle cx={geo.x(last.t)} cy={geo.y(last.fair)} r="4" fill="var(--text)" stroke="var(--panel)" strokeWidth="2" />
          {geo.labelEnds
            ? geo.ends.map((e, i) => (
                <text key={e.key} x={geo.x(last.t) + 9} y={geo.endYs[i] + 4} fontSize="11" className="num" fill={e.key === "fair" ? "var(--text)" : "var(--muted)"}>
                  {e.text}
                </text>
              ))
            : null}

          {hp ? (
            <g>
              <line x1={hoverX} x2={hoverX} y1={M.top} y2={geo.plotBottom} stroke="var(--muted)" strokeWidth="1" />
              {hp.close != null ? <circle cx={hoverX} cy={geo.y(hp.close)} r="3.5" fill="var(--panel)" stroke="var(--muted)" strokeWidth="1.5" /> : null}
              <circle cx={hoverX} cy={geo.y(hp.fair)} r="4" fill="var(--text)" stroke="var(--panel)" strokeWidth="2" />
            </g>
          ) : null}
          <rect
            x={geo.left}
            y={M.top}
            width={Math.max(0, geo.innerW)}
            height={geo.plotBottom - M.top}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hp ? (
          <div
            className="pointer-events-none absolute top-2 z-10 rounded-lg border border-line bg-panel px-3 py-2 text-xs shadow-lg"
            style={{ width: TIP_W, left: hoverX + 12 + TIP_W > width ? Math.max(0, hoverX - 12 - TIP_W) : hoverX + 12 }}
          >
            <div className="text-muted">{etHover.format(hp.t)} ET</div>
            <div className="mb-1 text-muted">{sessionLabel(hp.s)}</div>
            <div className="flex items-center gap-2">
              <svg width="12" height="6" aria-hidden>
                <line x1="0" y1="3" x2="12" y2="3" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span className="num font-semibold text-ink">{price(hp.fair)}</span>
              <span className="text-muted">fair value</span>
            </div>
            {hp.close != null ? (
              <>
                <div className="flex items-center gap-2">
                  <svg width="12" height="6" aria-hidden>
                    <line x1="0" y1="3" x2="12" y2="3" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="3 2" />
                  </svg>
                  <span className="num text-ink">{price(hp.close)}</span>
                  <span className="text-muted">last US close</span>
                </div>
                <div className="mt-1 text-muted">
                  <span className="num font-semibold text-ink">{since(hp)}</span> since the close
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <details className="text-xs text-muted">
        <summary className="cursor-pointer select-none">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr>
              <th className="py-1 font-medium">Time (ET)</th>
              <th className="py-1 font-medium">Session</th>
              <th className="py-1 text-right font-medium">Fair value</th>
              <th className="py-1 text-right font-medium">Last US close</th>
              <th className="py-1 text-right font-medium">Since close</th>
            </tr>
          </thead>
          <tbody>
            {points
              .filter((_, k, arr) => k % Math.max(1, Math.floor(arr.length / 28)) === 0 || k === arr.length - 1)
              .map((p) => (
                <tr key={p.t}>
                  <td className="py-0.5">{etHover.format(p.t)}</td>
                  <td className="py-0.5">{sessionLabel(p.s)}</td>
                  <td className="num py-0.5 text-right">{price(p.fair)}</td>
                  <td className="num py-0.5 text-right">{price(p.close)}</td>
                  <td className="num py-0.5 text-right">{since(p) ?? "--"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
