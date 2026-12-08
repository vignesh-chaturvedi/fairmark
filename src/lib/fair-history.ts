/**
 * Fair value around the clock against the last US close, from the recorder's
 * history rows (see ./history). Every number here is a Fairmark reading, not an
 * exchange print:
 *   close   the last fair value recorded in a regular session, within 15 minutes of
 *           the closing bell. In US hours fair value is the median of the venues'
 *           index prices, which track the stock itself.
 *   open    the first regular-session reading whose fair value reflects at least a
 *           minute of trading. Fair value is now rolled forward to its reading's
 *           moment, so that is the first reading after 9:30. Before that, fair value
 *           was CoinGecko's consensus from ~11 minutes earlier (every ticker's last
 *           trade 10+ minutes back), so for those days it is the reading ~12 minutes in.
 *   before  the last 24/7 fair value (perps) recorded in the 15 minutes before the bell.
 */
import { fairAsOfMs, type HistoryRow } from "./history";
import { etParts, nextRegularOpen, previousTradingDay, regularSession, type Session } from "./market-hours";
import { median } from "./stats";

export interface FairPoint {
  /** unix ms */
  t: number;
  s: Session;
  fair: number;
  /** The last US close while the regular session is shut; null in US hours or when that close wasn't recorded. */
  close: number | null;
}

export interface UsOpen {
  /** New York date of the open. */
  date: string;
  /** The opening bell. */
  bellT: number;
  /** The reading used as the opening price (see OPEN_SETTLE_MS). */
  openT: number;
  open: number;
  closeT: number;
  close: number;
  /** Last 24/7 fair value recorded before the bell. */
  beforeT: number;
  before: number;
  /** Opening gap: open vs the previous close. */
  gapBps: number;
  /** Fair value just before the bell vs the open. */
  fairMissBps: number;
  /** The previous close vs the open. */
  closeMissBps: number;
  /**
   * Since when fair value had been past halfway from the close to the open, all the
   * way to the bell. Null when the gap was too small to call or it never got there.
   */
  leadT: number | null;
}

export interface OpenSummary {
  count: number;
  /** Median |fair value before the bell vs open|. */
  fairMissBps: number | null;
  /** Median |opening gap|. */
  gapBps: number | null;
  /** Opens where fair value was nearer the open than the close was. */
  fairNearer: number;
}

/** Readings this close to a bell count as the close or "just before the bell". */
export const NEAR_BELL_MS = 15 * 60_000;
/** A reading counts as the opening price once its fair value reflects this much trading after the bell... */
export const OPEN_SETTLE_MS = 60_000;
/** ...and no more than this (later readings have drifted away from the open). */
const OPEN_LATEST_MS = OPEN_SETTLE_MS + NEAR_BELL_MS;
const OPEN_SEARCH_MS = 30 * 60_000;
/** Below this the opening gap is noise, so no lead time is given. */
export const LEAD_MIN_GAP_BPS = 50;
/** Readings further apart than this are a recorder outage, not a trend. */
export const OUTAGE_MS = 30 * 60_000;

interface Reading {
  t: number;
  s: Session;
  f: number;
  /** The moment f reflects (unix ms). */
  asOf: number;
}

function readings(rows: readonly HistoryRow[]): Reading[] {
  const out: Reading[] = [];
  for (const r of rows) {
    const t = Date.parse(r.t);
    if (r.f != null && Number.isFinite(r.f) && r.f > 0 && Number.isFinite(t)) out.push({ t, s: r.s, f: r.f, asOf: fairAsOfMs(r, t) });
  }
  return out.sort((a, b) => a.t - b.t);
}

const dayOf = (t: number) => etParts(new Date(t)).date;
const bpsOf = (a: number, b: number) => (a / b - 1) * 1e4;

/** A regular-session reading from the last 15 minutes before that day's closing bell. */
function isClose(r: Reading): boolean {
  if (r.s !== "regular") return false;
  const bell = regularSession(dayOf(r.t)).close.getTime();
  return bell - r.t >= 0 && bell - r.t <= NEAR_BELL_MS;
}

/** Every reading's fair value, with the last close alongside it while the US market is shut. */
export function fairSeries(rows: readonly HistoryRow[]): FairPoint[] {
  const out: FairPoint[] = [];
  let last: Reading | null = null;
  let stale = true;
  let close: number | null = null;
  let until = 0;
  for (const r of readings(rows)) {
    if (r.s === "regular") {
      last = r;
      stale = true;
      out.push({ t: r.t, s: r.s, fair: r.f, close: null });
      continue;
    }
    if (stale) {
      // First reading after US hours: the close holds until the next opening bell.
      stale = false;
      close = last && isClose(last) ? last.f : null;
      until = last ? nextRegularOpen(new Date(last.t)).getTime() : 0;
    }
    out.push({ t: r.t, s: r.s, fair: r.f, close: close != null && r.t < until ? close : null });
  }
  return out;
}

/** Each US open in the rows where the close, the open and fair value just before the bell were all recorded. */
export function usOpens(rows: readonly HistoryRow[]): UsOpen[] {
  const opens: UsOpen[] = [];
  const rs = readings(rows);
  let last: Reading | null = null;
  let stretch: Reading[] = [];
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i];
    if (r.s !== "regular") {
      stretch.push(r);
      continue;
    }
    if (last && stretch.length) {
      const o = openAfter(last, stretch, rs, i);
      if (o) opens.push(o);
    }
    stretch = [];
    last = r;
  }
  return opens;
}

/** `rs[first]` is the first regular-session reading after `stretch`; `close` the last one before it. */
function openAfter(close: Reading, stretch: readonly Reading[], rs: readonly Reading[], first: number): UsOpen | null {
  const date = dayOf(rs[first].t);
  const bell = regularSession(date).open.getTime();
  let open: Reading | null = null;
  for (let j = first; j < rs.length && rs[j].s === "regular" && rs[j].t <= bell + OPEN_SEARCH_MS; j++) {
    if (rs[j].asOf >= bell + OPEN_SETTLE_MS) {
      if (rs[j].asOf <= bell + OPEN_LATEST_MS) open = rs[j];
      break;
    }
  }
  const before = stretch[stretch.length - 1];
  if (!open) return null;
  if (before.t >= bell || bell - before.t > NEAR_BELL_MS) return null;
  if (!isClose(close) || dayOf(close.t) !== previousTradingDay(date)) return null;
  const gapBps = bpsOf(open.f, close.f);
  return {
    date,
    bellT: bell,
    openT: open.t,
    open: open.f,
    closeT: close.t,
    close: close.f,
    beforeT: before.t,
    before: before.f,
    gapBps,
    fairMissBps: bpsOf(before.f, open.f),
    closeMissBps: bpsOf(close.f, open.f),
    leadT: Math.abs(gapBps) >= LEAD_MIN_GAP_BPS ? leadTime(close.f, open.f, stretch) : null,
  };
}

/** Start of the final run of readings past halfway from the close to the open, if that run reaches the bell. */
function leadTime(close: number, open: number, stretch: readonly Reading[]): number | null {
  const mid = (close + open) / 2;
  const dir = Math.sign(open - close);
  let k = stretch.length;
  while (k > 0 && (stretch[k - 1].f - mid) * dir > 0) k--;
  return k < stretch.length ? stretch[k].t : null;
}

export function summarizeOpens(opens: readonly UsOpen[]): OpenSummary {
  return {
    count: opens.length,
    fairMissBps: median(opens.map((o) => Math.abs(o.fairMissBps))),
    gapBps: median(opens.map((o) => Math.abs(o.gapBps))),
    fairNearer: opens.filter((o) => Math.abs(o.fairMissBps) < Math.abs(o.closeMissBps)).length,
  };
}

/** A session change, a new close or a recorder outage between two readings. */
const breaksBetween = (a: FairPoint, b: FairPoint) => a.s !== b.s || a.close !== b.close || b.t - a.t > OUTAGE_MS;

/**
 * Keep about `max` readings: every n-th one plus the first and last of each stretch
 * (a stretch ends at a session change, a new close or a recorder outage), so every
 * point is a real reading and a move at the bell stays sharp.
 */
export function downsampleFair(points: readonly FairPoint[], max: number): FairPoint[] {
  if (points.length <= max) return [...points];
  const size = Math.ceil(points.length / max);
  const out: FairPoint[] = [];
  let n = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const starts = i === 0 || breaksBetween(points[i - 1], p);
    const ends = i === points.length - 1 || breaksBetween(p, points[i + 1]);
    n++;
    if (starts || ends || n >= size) {
      out.push(p);
      n = 0;
    }
  }
  return out;
}
