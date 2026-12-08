import { describe, expect, it } from "vitest";
import { alignToFair, downsample, historyRow, offHoursBands, parseHistory, seriesFor, seriesStats, type HistoryRow } from "../src/lib/history";

const row = (t: string, s: HistoryRow["s"], ask: number | null, bid: number | null): HistoryRow => ({
  t,
  s,
  f: 420,
  tk: ask == null ? {} : { M: [ask, bid] },
});

const rows: HistoryRow[] = [
  row("2026-12-05T15:00:00Z", "closed", 30, 10), // Saturday: mid +20
  row("2026-12-05T15:04:00Z", "closed", 50, 30), // mid +40
  row("2026-12-07T15:00:00Z", "regular", 4, -2), // Monday: mid +1
  row("2026-12-07T15:04:00Z", "regular", null, null), // no quote
  row("2026-12-07T21:30:00Z", "post", -10, -30), // mid -20
];

describe("historyRow", () => {
  it("keeps comparable quotes, rounds to 0.1 bps and drops unit mismatches", () => {
    const r = historyRow("2026-12-02T12:00:00Z", "pre", 419.123456, [
      { mint: "A", ask: 3.14159, bid: -1.04 },
      { mint: "B", ask: -3100, bid: -3300 }, // pre-IPO style unit mismatch
      { mint: "C", ask: null, bid: 2 },
    ]);
    expect(r.tk).toEqual({ A: [3.1, -1] });
    expect(r.f).toBe(419.1235);
    expect(r.a).toBeUndefined();
    expect(historyRow("2026-12-02T12:00:00Z", "pre", 419, [], Date.parse("2026-12-02T12:02:30Z") / 1000).a).toBe(150);
  });
});

describe("history series", () => {
  it("parses JSONL, skipping broken and old lines, sorted by time", () => {
    const text = [JSON.stringify(rows[1]), "{broken", JSON.stringify(rows[0]), JSON.stringify(row("2026-11-01T00:00:00Z", "closed", 1, 1))].join("\n");
    const parsed = parseHistory(text, Date.parse("2026-12-01T00:00:00Z"));
    expect(parsed.map((r) => r.t)).toEqual([rows[0].t, rows[1].t]);
  });

  it("builds mid premiums and leaves gaps where there was no quote", () => {
    const pts = seriesFor(rows, "M");
    expect(pts.map((p) => p.mid)).toEqual([20, 40, 1, null, -20]);
  });

  it("finds off-hours bands", () => {
    const bands = offHoursBands(rows);
    expect(bands[0]).toEqual({ start: Date.parse(rows[0].t), end: Date.parse(rows[2].t) });
    expect(bands[1].start).toBe(Date.parse(rows[4].t));
  });

  it("separates regular-session and off-hours averages", () => {
    const s = seriesStats(rows, seriesFor(rows, "M"));
    expect(s.regularAvg).toBe(1);
    expect(s.offHoursAvg).toBeCloseTo((20 + 40 - 20) / 3, 10);
    expect(s.widest).toEqual({ value: 40, t: Date.parse(rows[1].t) });
    expect(s.current).toBe(-20);
    expect(s.points).toBe(4);
  });

  it("downsamples into averaged buckets", () => {
    const pts = Array.from({ length: 10 }, (_, i) => ({ t: i, ask: i, bid: i, mid: i }));
    const d = downsample(pts, 5);
    expect(d).toHaveLength(5);
    expect(d[0].mid).toBe(0.5);
  });
});

describe("alignToFair", () => {
  // Tokens reprice at 10:00; the fair value reporting that move only arrives at 10:12.
  const at = (t: string, f: number, tokenPrice: number): HistoryRow => {
    const p = Math.round((tokenPrice / f - 1) * 1e5) / 10;
    return { t, s: "pre", f, tk: { M: [p, p] } };
  };
  const rows = [
    at("2026-12-07T09:52:00Z", 100, 100),
    at("2026-12-07T09:56:00Z", 100, 100),
    at("2026-12-07T10:00:00Z", 100, 90),
    at("2026-12-07T10:04:00Z", 100, 90), // raw premium -1000 bps: fair value hasn't moved yet
    at("2026-12-07T10:08:00Z", 100, 90),
    at("2026-12-07T10:12:00Z", 90, 90),
    at("2026-12-07T10:16:00Z", 90, 90),
    at("2026-12-07T10:20:00Z", 90, 90),
  ];

  it("compares each quote with the fair value read 12 minutes later", () => {
    expect(seriesFor(rows, "M")[3].mid).toBe(-1000);
    const mids = seriesFor(alignToFair(rows), "M").map((p) => p.mid);
    // 10:00 is matched right where fair value jumped 10%, so it's left out as ambiguous.
    expect(mids).toEqual([0, 0, null, 0, 0, null, null, null]);
  });

  it("matches live-rolled rows with their own fair value, and finds the match across the switch", () => {
    // From 10:12 on, rows carry a (fair value reflects 100 s after the row); before, fair value trailed by ~11 min.
    const mixed = rows.map((r, i) => (i >= 5 ? { ...r, a: 100 } : r));
    const mids = seriesFor(alignToFair(mixed), "M").map((p) => p.mid);
    expect(mids.slice(5)).toEqual([0, 0, 0]); // live rows: their own fair value
    expect(mids[1]).toBe(0); // 09:56's moment is covered by the 10:08 reading (old row, fair as of 09:57)
  });

  it("skips quotes whose later reading is missing (recorder outage)", () => {
    const gap = [rows[0], at("2026-12-07T10:30:00Z", 90, 90)];
    expect(seriesFor(alignToFair(gap), "M").map((p) => p.mid)).toEqual([null, null]);
  });
});
