/**
 * Premium history: one compact row per recorder cycle per asset.
 *   { t, s: session, f: fair value, tk: { [mint]: [ask premium bps, bid premium bps] } }
 * Files live in data/recordings/history/<rwaId>.jsonl.
 */
import type { Session } from "./market-hours";
import { SUSPECT_PREMIUM_BPS } from "./units";

export interface HistoryRow {
  t: string;
  s: Session;
  f: number | null;
  tk: Record<string, [number | null, number | null]>;
}

export interface HistoryPoint {
  /** unix ms */
  t: number;
  ask: number | null;
  bid: number | null;
  mid: number | null;
}

export interface Band {
  start: number;
  end: number;
}

export interface SeriesStats {
  current: number | null;
  regularAvg: number | null;
  offHoursAvg: number | null;
  widest: { value: number; t: number } | null;
  points: number;
}

const round1 = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);

/** One history row from a snapshot's asset (only comparable, non-suspect tokens). */
export function historyRow(
  t: string,
  session: Session,
  fair: number | null,
  tokens: Array<{ mint: string; ask: number | null; bid: number | null }>,
): HistoryRow {
  const tk: HistoryRow["tk"] = {};
  for (const x of tokens) {
    if (x.ask == null || x.bid == null) continue;
    if (Math.abs((x.ask + x.bid) / 2) > SUSPECT_PREMIUM_BPS) continue;
    tk[x.mint] = [round1(x.ask), round1(x.bid)];
  }
  return { t, s: session, f: fair == null ? null : Math.round(fair * 1e4) / 1e4, tk };
}

export function parseHistory(text: string, sinceMs: number): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as HistoryRow;
      if (Date.parse(r.t) >= sinceMs) rows.push(r);
    } catch {
      // skip a partially written line
    }
  }
  return rows.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
}

export function seriesFor(rows: readonly HistoryRow[], mint: string): HistoryPoint[] {
  return rows.map((r) => {
    const v = r.tk[mint];
    const ask = v?.[0] ?? null;
    const bid = v?.[1] ?? null;
    return { t: Date.parse(r.t), ask, bid, mid: ask != null && bid != null ? Math.round(((ask + bid) / 2) * 10) / 10 : null };
  });
}

/** Contiguous stretches when the US regular session was not open. */
export function offHoursBands(rows: readonly HistoryRow[]): Band[] {
  const bands: Band[] = [];
  let start: number | null = null;
  for (let i = 0; i < rows.length; i++) {
    const t = Date.parse(rows[i].t);
    const off = rows[i].s !== "regular";
    if (off && start == null) start = t;
    if (!off && start != null) {
      bands.push({ start, end: t });
      start = null;
    }
  }
  if (start != null && rows.length) bands.push({ start, end: Date.parse(rows[rows.length - 1].t) });
  return bands;
}

export function seriesStats(rows: readonly HistoryRow[], points: readonly HistoryPoint[]): SeriesStats {
  const reg: number[] = [];
  const off: number[] = [];
  let widest: SeriesStats["widest"] = null;
  points.forEach((p, i) => {
    if (p.mid == null) return;
    (rows[i]?.s === "regular" ? reg : off).push(p.mid);
    if (!widest || Math.abs(p.mid) > Math.abs(widest.value)) widest = { value: p.mid, t: p.t };
  });
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const last = [...points].reverse().find((p) => p.mid != null);
  return { current: last?.mid ?? null, regularAvg: avg(reg), offHoursAvg: avg(off), widest, points: reg.length + off.length };
}

/** Average points into at most `max` time buckets so long ranges stay light. */
export function downsample(points: readonly HistoryPoint[], max: number): HistoryPoint[] {
  if (points.length <= max) return [...points];
  const size = Math.ceil(points.length / max);
  const out: HistoryPoint[] = [];
  for (let i = 0; i < points.length; i += size) {
    const bucket = points.slice(i, i + size);
    const mean = (k: "ask" | "bid" | "mid") => {
      const xs = bucket.map((p) => p[k]).filter((x): x is number => x != null);
      return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;
    };
    out.push({ t: bucket[Math.floor(bucket.length / 2)].t, ask: mean("ask"), bid: mean("bid"), mid: mean("mid") });
  }
  return out;
}
