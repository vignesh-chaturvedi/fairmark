import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";
import { downsampleFair, fairSeries, summarizeOpens, usOpens, type FairPoint, type OpenSummary, type UsOpen } from "../fair-history";
import { alignToFair, downsample, offHoursBands, parseHistory, seriesFor, seriesStats, type Band, type HistoryPoint, type SeriesStats } from "../history";
import { getMintFacts, type MintFacts } from "../solana/mint";
import { unitInfo } from "../units";
import { findAsset, loadUniverse } from "../universe";

export interface PremiumSeries {
  mint: string;
  symbol: string;
  issuerName: string;
  points: HistoryPoint[];
  stats: SeriesStats;
}

export interface PremiumHistory {
  rwaId: string;
  from: number;
  to: number;
  series: PremiumSeries[];
  bands: Band[];
}

export interface FairHistory {
  rwaId: string;
  from: number;
  to: number;
  points: FairPoint[];
  bands: Band[];
  /** US opens inside the window, oldest first. */
  opens: UsOpen[];
  summary: OpenSummary;
}

/** Chart points per series: 360 for 3 days, ~590 for a week (one per ~17 minutes). */
const maxPoints = (hours: number) => Math.min(600, Math.max(360, Math.round(hours * 3.5)));

/** The recorder's JSONL for an asset, or null when this machine has none. */
async function readHistory(rwaId: string): Promise<string | null> {
  try {
    return await readFile(path.join(process.cwd(), "data", "recordings", "history", `${rwaId}.jsonl`), "utf8");
  } catch {
    return null;
  }
}

/** Premium vs fair value for each of an asset's Solana tokens over the last `hours`. */
export async function getPremiumHistory(rwaId: string, hours = 72): Promise<PremiumHistory | null> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 120, expire: 900 });

  const asset = findAsset(loadUniverse(), rwaId); // also guards the file path
  if (!asset) return null;
  const text = await readHistory(asset.rwaId);
  if (text == null) return null;
  const to = Date.now();
  const rows = parseHistory(text, to - hours * 3600_000);
  if (rows.length < 2) return null;
  // Quotes are live but CoinGecko's perp data is ~11 minutes old: compare each quote with fair value for the same moment.
  const clean = alignToFair(rows);

  const tokens = asset.tokens.filter((t) => unitInfo(asset, t).comparable);
  const facts = await getMintFacts(tokens.map((t) => t.mint)).catch(() => new Map<string, MintFacts>());
  const series: PremiumSeries[] = tokens
    .map((t) => {
      const full = seriesFor(clean, t.mint);
      return {
        mint: t.mint,
        symbol: facts.get(t.mint)?.symbol || t.symbol.toUpperCase(),
        issuerName: t.issuerName,
        points: downsample(full, maxPoints(hours)),
        stats: seriesStats(clean, full),
      };
    })
    .filter((s) => s.stats.points > 0);
  if (series.length === 0) return null;

  return { rwaId, from: Date.parse(rows[0].t), to: Date.parse(rows[rows.length - 1].t), series, bands: offHoursBands(rows) };
}

/**
 * Fair value per share over the last `hours`, with the last US close held while the
 * market is shut, and a scorecard of each US open: how far the close and fair value
 * just before the bell were from the opening price.
 */
export async function getFairHistory(rwaId: string, hours = 168): Promise<FairHistory | null> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 120, expire: 900 });

  const asset = findAsset(loadUniverse(), rwaId);
  if (!asset) return null;
  const text = await readHistory(asset.rwaId);
  if (text == null) return null;
  const from = Date.now() - hours * 3600_000;
  // A few days more, so a window that starts on a weekend still finds Friday's close.
  const rows = parseHistory(text, from - 4 * 86_400_000);
  const points = fairSeries(rows).filter((p) => p.t >= from);
  if (points.length < 2) return null;
  const opens = usOpens(rows).filter((o) => o.openT >= from);
  return {
    rwaId,
    from: points[0].t,
    to: points[points.length - 1].t,
    points: downsampleFair(points, maxPoints(hours)),
    bands: offHoursBands(rows.filter((r) => Date.parse(r.t) >= from)),
    opens,
    summary: summarizeOpens(opens),
  };
}
