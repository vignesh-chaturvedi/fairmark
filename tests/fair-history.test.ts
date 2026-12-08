import { describe, expect, it } from "vitest";
import { downsampleFair, fairSeries, summarizeOpens, usOpens, type FairPoint } from "../src/lib/fair-history";
import type { HistoryRow } from "../src/lib/history";
import { previousTradingDay, regularSession } from "../src/lib/market-hours";

// December 2026 is EST (UTC-5): the bell rings at 14:30 UTC and closes at 21:00 UTC.
const r = (t: string, s: HistoryRow["s"], f: number | null): HistoryRow => ({ t, s, f, tk: {} });

const weekend: HistoryRow[] = [
  r("2026-12-04T20:53:00Z", "regular", 409.5),
  r("2026-12-04T20:57:00Z", "regular", 410), // Friday close
  r("2026-12-04T21:05:00Z", "post", 409),
  r("2026-12-05T15:00:00Z", "closed", 405),
  r("2026-12-07T11:55:00Z", "pre", 411),
  r("2026-12-07T11:59:00Z", "pre", 371), // the move, 2.5 h before the bell
  r("2026-12-07T14:27:00Z", "pre", 373.2), // just before the bell
  r("2026-12-07T14:31:00Z", "regular", 373.5), // still the pre-market price: the perp data is ~11 min old
  r("2026-12-07T14:43:00Z", "regular", 363.8), // first reading that reflects the open
  r("2026-12-07T15:00:00Z", "regular", 362),
];

describe("market-hours bells", () => {
  it("gives the bells in UTC, with DST and early closes", () => {
    expect(regularSession("2026-12-07").open.toISOString()).toBe("2026-12-07T14:30:00.000Z");
    expect(regularSession("2026-12-07").close.toISOString()).toBe("2026-12-07T21:00:00.000Z");
    expect(regularSession("2026-07-01").open.toISOString()).toBe("2026-07-01T13:30:00.000Z");
    expect(regularSession("2026-12-24").close.toISOString()).toBe("2026-12-24T18:00:00.000Z");
  });

  it("steps back over weekends and holidays", () => {
    expect(previousTradingDay("2026-12-07")).toBe("2026-12-04");
    expect(previousTradingDay("2026-11-27")).toBe("2026-11-25");
  });
});

describe("fairSeries", () => {
  it("holds Friday's close through the weekend and drops it in US hours", () => {
    const s = fairSeries(weekend);
    expect(s.map((p) => p.close)).toEqual([null, null, 410, 410, 410, 410, 410, null, null, null]);
    expect(s[5]).toMatchObject({ s: "pre", fair: 371 });
  });

  it("has no close when the recorder missed the closing bell", () => {
    const late = [r("2026-12-04T19:00:00Z", "regular", 410), ...weekend.slice(2)];
    expect(fairSeries(late).every((p) => p.close == null)).toBe(true);
  });

  it("drops the close once a session went unrecorded", () => {
    const rows = [r("2026-12-03T20:58:00Z", "regular", 400), r("2026-12-04T01:00:00Z", "overnight", 401), r("2026-12-04T22:00:00Z", "post", 405)];
    expect(fairSeries(rows).map((p) => p.close)).toEqual([null, 400, null]);
  });

  it("skips rows without a fair value", () => {
    expect(fairSeries([r("2026-12-05T15:00:00Z", "closed", null)])).toEqual([]);
  });
});

describe("usOpens", () => {
  it("scores the open: gap, fair value before the bell and lead time", () => {
    const [o, ...rest] = usOpens(weekend);
    expect(rest).toHaveLength(0);
    expect(o.date).toBe("2026-12-07");
    expect(o).toMatchObject({ close: 410, before: 373.2, open: 363.8 });
    expect(o.bellT).toBe(Date.parse("2026-12-07T14:30:00Z"));
    expect(o.openT).toBe(Date.parse("2026-12-07T14:43:00Z"));
    expect(o.gapBps).toBeCloseTo((363.8 / 410 - 1) * 1e4, 6);
    expect(o.fairMissBps).toBeCloseTo((373.2 / 363.8 - 1) * 1e4, 6);
    expect(o.closeMissBps).toBeCloseTo((410 / 363.8 - 1) * 1e4, 6);
    expect(o.leadT).toBe(Date.parse("2026-12-07T11:59:00Z"));
  });

  it("uses the first reading after the bell once fair value is rolled forward live", () => {
    // Rolled-forward rows record their as-of offset (a, seconds): fair value reflects the reading's own moment.
    const live = weekend.map((x) => ({ ...x, a: 100 }));
    const [o] = usOpens(live.map((x) => (x.t === "2026-12-07T14:31:00Z" ? { ...x, f: 364.2 } : x)));
    expect(o.openT).toBe(Date.parse("2026-12-07T14:31:00Z"));
    expect(o.open).toBe(364.2);
  });

  it("gives no lead time for a small gap, or when fair value only got there at the end", () => {
    const small = weekend.map((x) => (x.s === "regular" && x.t.startsWith("2026-12-07") ? { ...x, f: 411 } : x));
    expect(usOpens(small)[0].leadT).toBeNull();
    const flat = weekend.map((x) => (x.t === "2026-12-07T14:27:00Z" ? { ...x, f: 409 } : x));
    expect(usOpens(flat)[0].leadT).toBeNull();
  });

  it("needs a reading just before the bell, an opening reading and the previous day's close", () => {
    expect(usOpens(weekend.filter((x) => x.t !== "2026-12-07T14:27:00Z"))).toHaveLength(0);
    expect(usOpens(weekend.filter((x) => x.t !== "2026-12-07T14:43:00Z"))).toHaveLength(0); // next one is 30 min in
    const thursdayClose = [r("2026-12-03T20:58:00Z", "regular", 400), ...weekend.slice(2)];
    expect(usOpens(thursdayClose)).toHaveLength(0);
  });

  it("summarizes how near each guess was to the open", () => {
    const opens = usOpens(weekend);
    const s = summarizeOpens(opens);
    expect(s.count).toBe(1);
    expect(s.fairNearer).toBe(1);
    expect(s.fairMissBps).toBeCloseTo(Math.abs(opens[0].fairMissBps), 6);
    expect(s.gapBps).toBeCloseTo(Math.abs(opens[0].gapBps), 6);
    expect(summarizeOpens([])).toEqual({ count: 0, fairMissBps: null, gapBps: null, fairNearer: 0 });
  });
});

describe("downsampleFair", () => {
  const pts = (n: number, s: FairPoint["s"], t0: number, close: number | null): FairPoint[] =>
    Array.from({ length: n }, (_, i) => ({ t: t0 + i * 240_000, s, fair: 100 + i, close }));

  it("keeps real readings, including the first and last of each stretch", () => {
    const a = pts(60, "closed", 0, 99);
    const b = pts(60, "pre", 60 * 240_000, 99);
    const d = downsampleFair([...a, ...b], 20);
    expect(d.length).toBeLessThanOrEqual(30);
    expect(d[0]).toBe(a[0]);
    expect(d).toContain(a[59]);
    expect(d).toContain(b[0]);
    expect(d[d.length - 1]).toBe(b[59]);
    expect(d.every((p) => a.includes(p) || b.includes(p))).toBe(true);
  });

  it("leaves short series alone", () => {
    const a = pts(5, "regular", 0, null);
    expect(downsampleFair(a, 10)).toEqual(a);
  });
});
