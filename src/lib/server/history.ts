import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";
import { downsample, offHoursBands, parseHistory, seriesFor, seriesStats, type Band, type HistoryPoint, type SeriesStats } from "../history";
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

const MAX_POINTS = 360;

/** Premium vs fair value for each of an asset's Solana tokens over the last `hours`. */
export async function getPremiumHistory(rwaId: string, hours = 72): Promise<PremiumHistory | null> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 120, expire: 900 });

  const asset = findAsset(loadUniverse(), rwaId); // also guards the file path
  if (!asset) return null;
  let text = "";
  try {
    text = await readFile(path.join(process.cwd(), "data", "recordings", "history", `${asset.rwaId}.jsonl`), "utf8");
  } catch {
    return null; // no recorder history on this machine
  }
  const to = Date.now();
  const rows = parseHistory(text, to - hours * 3600_000);
  if (rows.length < 2) return null;

  const tokens = asset.tokens.filter((t) => unitInfo(asset, t).comparable);
  const facts = await getMintFacts(tokens.map((t) => t.mint)).catch(() => new Map<string, MintFacts>());
  const series: PremiumSeries[] = tokens
    .map((t) => {
      const full = seriesFor(rows, t.mint);
      return {
        mint: t.mint,
        symbol: facts.get(t.mint)?.symbol || t.symbol.toUpperCase(),
        issuerName: t.issuerName,
        points: downsample(full, MAX_POINTS),
        stats: seriesStats(rows, full),
      };
    })
    .filter((s) => s.stats.points > 0);
  if (series.length === 0) return null;

  return { rwaId, from: Date.parse(rows[0].t), to: Date.parse(rows[rows.length - 1].t), series, bands: offHoursBands(rows) };
}
