/**
 * Rebuild data/recordings/history/<rwaId>.jsonl from the full recordings
 * (data/recordings/YYYY-MM-DD.jsonl). Applies today's unit rules, so early
 * snapshots recorded before a fix don't leak bad premiums into the charts.
 *
 *   npm run backfill-history
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { historyRow } from "../src/lib/history";
import { unitInfo } from "../src/lib/units";
import type { Session } from "../src/lib/market-hours";
import type { Universe } from "../src/lib/universe";

const DIR = path.join(process.cwd(), "data", "recordings");
const HISTORY_DIR = path.join(DIR, "history");

interface CompactLine {
  t: string;
  session: Session;
  assets: Array<{
    id: string;
    fair: number | null;
    /** When fair reflects (unix s); missing before fair value was rolled forward live. */
    at?: number | null;
    tok: Array<{ mint: string; pAsk: number | null; pBid: number | null }>;
  }>;
}

async function main() {
  const universe = JSON.parse(await readFile(path.join(process.cwd(), "data", "universe.json"), "utf8")) as Universe;
  const comparable = new Set<string>();
  for (const a of universe.assets) for (const t of a.tokens) if (unitInfo(a, t).comparable) comparable.add(t.mint);

  const files = (await readdir(DIR)).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  const out = new Map<string, string[]>();
  let lines = 0;
  for (const f of files) {
    for (const line of (await readFile(path.join(DIR, f), "utf8")).split("\n")) {
      if (!line.trim()) continue;
      let snap: CompactLine;
      try {
        snap = JSON.parse(line) as CompactLine;
      } catch {
        continue;
      }
      lines++;
      for (const a of snap.assets) {
        const row = historyRow(
          snap.t,
          snap.session,
          a.fair,
          a.tok.filter((t) => comparable.has(t.mint)).map((t) => ({ mint: t.mint, ask: t.pAsk, bid: t.pBid })),
          a.at,
        );
        if (Object.keys(row.tk).length) out.set(a.id, [...(out.get(a.id) ?? []), JSON.stringify(row)]);
      }
    }
  }
  await mkdir(HISTORY_DIR, { recursive: true });
  for (const [id, rows] of out) await writeFile(path.join(HISTORY_DIR, `${id}.jsonl`), rows.join("\n") + "\n");
  console.log(`Read ${lines} snapshots from ${files.length} file(s); wrote history for ${out.size} assets.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
