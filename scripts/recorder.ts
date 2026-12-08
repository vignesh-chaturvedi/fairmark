/**
 * Records a snapshot of fair values, executable prices and premiums every
 * RECORDER_INTERVAL_SEC (default 180s) so we have real history across
 * weekends and market sessions.
 *
 *   npm run record
 *
 * Output:
 *   data/recordings/latest.json        full latest snapshot (read by the app in local dev)
 *   data/recordings/YYYY-MM-DD.jsonl   one compact line per cycle (UTC day)
 */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { recorderIntervalSec } from "../src/lib/config";
import { historyRow } from "../src/lib/history";
import { buildSnapshot, type Snapshot } from "../src/lib/snapshot";
import type { Universe } from "../src/lib/universe";

const DIR = path.join(process.cwd(), "data", "recordings");
const HISTORY_DIR = path.join(DIR, "history");
const UNIVERSE = path.join(process.cwd(), "data", "universe.json");
const QUOTE_SIZE_USD = Number(process.env.RECORDER_QUOTE_SIZE_USD) || 1_000;
const MAX_QUOTED = Number(process.env.RECORDER_MAX_QUOTED_TOKENS) || 50;

let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(`\n${sig}: finishing the current cycle, then exiting (press again to force).`);
  });
}

const fmtBps = (x: number | null | undefined) => (x == null ? "    -" : `${x >= 0 ? "+" : ""}${x.toFixed(1)}`.padStart(6));

/** Keep each line small: what we need to study premiums over time. */
function compact(s: Snapshot) {
  return {
    t: s.t,
    session: s.session,
    access: s.dataAccess,
    size: s.quoteSizeUsd,
    assets: s.assets.map((a) => ({
      id: a.rwaId,
      fair: a.fair.value,
      // When fair reflects (unix s), CoinGecko's consensus before rolling forward, and the live factor.
      at: a.fair.asOf,
      cg: a.fair.consensus,
      lf: a.fair.live?.factor ?? null,
      m: a.fair.method,
      lo: a.fair.low,
      hi: a.fair.high,
      idx: a.fair.indexMedian,
      perp: a.fair.perpMedian,
      n: a.fair.venuesUsed,
      v: a.fair.venues
        .filter((v) => !v.excluded)
        .map((v) => [v.exchangeId, v.price, v.index, Math.round(v.openInterestUsd), v.fundingRate]),
      tok: a.tokens.map((t) => ({
        mint: t.mint,
        mult: t.facts?.multiplier ?? null,
        paused: t.facts?.paused ?? null,
        ask: t.quote?.askPerRaw ?? null,
        bid: t.quote?.bidPerRaw ?? null,
        pAsk: t.premiumBps?.ask ?? null,
        pBid: t.premiumBps?.bid ?? null,
        pools: t.pools.map((p) => [p.address, Math.round(p.reserveUsd), p.lastTradePerRaw]),
      })),
    })),
    warnings: s.warnings,
  };
}

async function writeAtomic(file: string, data: string) {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

async function cycle(n: number) {
  const started = Date.now();
  const universe = JSON.parse(await readFile(UNIVERSE, "utf8")) as Universe;
  if (universe.assets.length === 0) {
    console.log("data/universe.json is empty. Run `npm run discover` first.");
    return;
  }
  const snap = await buildSnapshot(universe, { withQuotes: true, quoteSizeUsd: QUOTE_SIZE_USD, maxQuotedTokens: MAX_QUOTED });
  await mkdir(HISTORY_DIR, { recursive: true });
  await writeAtomic(path.join(DIR, "latest.json"), JSON.stringify(snap));
  await appendFile(path.join(DIR, `${snap.t.slice(0, 10)}.jsonl`), JSON.stringify(compact(snap)) + "\n");
  // Small per-asset history for the charts: premiums, and fair value even when no token got a quote.
  for (const a of snap.assets) {
    const row = historyRow(
      snap.t,
      snap.session,
      a.fair.value,
      a.tokens.filter((t) => t.premiumBps && !t.suspect).map((t) => ({ mint: t.mint, ask: t.premiumBps!.ask, bid: t.premiumBps!.bid })),
      a.fair.asOf,
    );
    if (row.f != null || Object.keys(row.tk).length) await appendFile(path.join(HISTORY_DIR, `${a.rwaId}.jsonl`), JSON.stringify(row) + "\n");
  }

  const withFair = snap.assets.filter((a) => a.fair.value != null).length;
  const quoted = snap.assets.flatMap((a) => a.tokens).filter((t) => t.premiumBps);
  console.log(
    `#${n} ${snap.t.slice(0, 19)}Z ${snap.sessionLabel} | ${snap.assets.length} assets, ${withFair} with fair value, ${quoted.length} tokens quoted | ${((Date.now() - started) / 1000).toFixed(0)}s`,
  );
  const movers = [...quoted].sort((a, b) => Math.abs(b.premiumBps!.mid) - Math.abs(a.premiumBps!.mid)).slice(0, 5);
  for (const t of movers) {
    console.log(`    ${t.symbol.padEnd(10)} mid ${fmtBps(t.premiumBps!.mid)} bps  ask ${fmtBps(t.premiumBps!.ask)}  bid ${fmtBps(t.premiumBps!.bid)}  (${t.issuerName})`);
  }
  for (const w of snap.warnings) console.log(`    ! ${w}`);
}

async function main() {
  const interval = recorderIntervalSec() * 1000;
  console.log(`Fairmark recorder: every ${interval / 1000}s, quotes for top ${MAX_QUOTED} tokens at $${QUOTE_SIZE_USD}. Ctrl+C to stop.`);
  for (let n = 1; !stopping; n++) {
    const started = Date.now();
    try {
      await cycle(n);
    } catch (err) {
      console.error(`#${n} cycle failed: ${(err as Error).message}`);
    }
    const wait = interval - (Date.now() - started);
    for (let waited = 0; waited < wait && !stopping; waited += 1_000) await new Promise((r) => setTimeout(r, 1_000));
  }
}

main();
