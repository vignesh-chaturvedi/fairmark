/**
 * Premium history: one compact row per recorder cycle per asset.
 *   { t, s: session, f: fair value, a: seconds from t to the moment f reflects,
 *     tk: { [mint]: [ask premium bps, bid premium bps] } }
 * Files live in data/recordings/history/<rwaId>.jsonl.
 */
import type { Session } from "./market-hours";
import { SUSPECT_PREMIUM_BPS } from "./units";

export interface HistoryRow {
  t: string;
  s: Session;
  f: number | null;
  /**
   * Seconds from `t` to the moment `f` reflects. Missing on rows recorded before
   * fair value was rolled forward live, when it was CoinGecko's consensus from
   * about 11 minutes earlier (LEGACY_FAIR_OFFSET_MS).
   */
  a?: number;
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
  /** Unix seconds: the moment `fair` reflects. */
  fairAsOf?: number | null,
): HistoryRow {
  const tk: HistoryRow["tk"] = {};
  for (const x of tokens) {
    if (x.ask == null || x.bid == null) continue;
    if (Math.abs((x.ask + x.bid) / 2) > SUSPECT_PREMIUM_BPS) continue;
    tk[x.mint] = [round1(x.ask), round1(x.bid)];
  }
  const row: HistoryRow = { t, s: session, f: fair == null ? null : Math.round(fair * 1e4) / 1e4, tk };
  if (fair != null && fairAsOf != null && Number.isFinite(fairAsOf)) row.a = Math.round(fairAsOf - Date.parse(t) / 1000);
  return row;
}

/** Fair value in rows from before it was rolled forward live trailed the row by about this much. */
export const LEGACY_FAIR_OFFSET_MS = -11 * 60_000;

/** The moment a row's fair value reflects (unix ms). */
export function fairAsOfMs(r: HistoryRow, t = Date.parse(r.t)): number {
  return t + (r.a != null ? r.a * 1000 : LEGACY_FAIR_OFFSET_MS);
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

/** A cycle's Jupiter quotes come on average about a minute after its row time. */
const QUOTE_OFFSET_MS = 60_000;
/** The fair value used must reflect a moment this close to the quote. */
const ALIGN_SLACK_MS = 3 * 60_000;
/** A fair-value jump this big right at the matching moment makes the match ambiguous. */
const AMBIGUOUS_JUMP = 0.01;
const SEARCH_BACK_MS = 10 * 60_000;
const SEARCH_AHEAD_MS = 20 * 60_000;

/**
 * Re-price every token quote against fair value for the same moment. Rows record
 * when their fair value is "as of" (fairAsOfMs): live-rolled rows reflect their own
 * moment, while older rows carried CoinGecko's consensus from ~11 minutes earlier,
 * so their quotes are matched with the reading about 12 minutes later. Measured on
 * those older recordings, the match cuts the typical stock's average premium from
 * 23 to 15 bps. Quotes are left out when no fair value is close enough to their
 * moment (the newest minutes of old rows, recorder outages), and when fair value
 * jumped more than 1% right at the matching moment, since the quote could belong
 * to either side of the jump.
 */
export function alignToFair(rows: readonly HistoryRow[]): HistoryRow[] {
  const ts = rows.map((r) => Date.parse(r.t));
  const asOf = rows.map((r, i) => fairAsOfMs(r, ts[i]));
  let lo = 0;
  return rows.map((r, i) => {
    const target = ts[i] + QUOTE_OFFSET_MS;
    while (ts[lo] < ts[i] - SEARCH_BACK_MS) lo++;
    let j = -1;
    for (let k = lo; k < rows.length && ts[k] <= ts[i] + SEARCH_AHEAD_MS; k++) {
      if (rows[k].f != null && (j < 0 || Math.abs(asOf[k] - target) < Math.abs(asOf[j] - target))) j = k;
    }
    const f0 = r.f;
    if (f0 == null || j < 0 || Math.abs(asOf[j] - target) > ALIGN_SLACK_MS) return { ...r, tk: {} };
    const f1 = rows[j].f!;
    // The nearest fair value on the other side of the moment: a jump between the two makes the match ambiguous.
    const before = asOf[j] >= target;
    let across = -1;
    for (let k = lo; k < rows.length && ts[k] <= ts[i] + SEARCH_AHEAD_MS; k++) {
      if (rows[k].f == null || (before ? asOf[k] >= target : asOf[k] <= target)) continue;
      if (across < 0 || Math.abs(asOf[k] - target) < Math.abs(asOf[across] - target)) across = k;
    }
    if (across >= 0 && Math.abs(asOf[across] - target) <= 2 * ALIGN_SLACK_MS && Math.abs(rows[across].f! / f1 - 1) > AMBIGUOUS_JUMP) {
      return { ...r, tk: {} };
    }
    const reprice = (x: number | null) => (x == null ? null : round1(((f0 * (1 + x / 1e4)) / f1 - 1) * 1e4));
    const tk: HistoryRow["tk"] = {};
    for (const [mint, [ask, bid]] of Object.entries(r.tk)) tk[mint] = [reprice(ask), reprice(bid)];
    return { ...r, tk };
  });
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
