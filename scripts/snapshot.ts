/**
 * Print one snapshot as a table.
 *
 *   npm run snapshot                 fair values + indicative pool prices
 *   npm run snapshot -- --quotes     also executable Jupiter quotes (slower)
 *   npm run snapshot -- --asset tesla --quotes
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildSnapshot } from "../src/lib/snapshot";
import type { Universe } from "../src/lib/universe";

const args = process.argv.slice(2);
const withQuotes = args.includes("--quotes");
const assetIdx = args.indexOf("--asset");
const rwaIds = assetIdx >= 0 ? [args[assetIdx + 1]] : undefined;

const usd = (x: number | null | undefined, d = 2) => (x == null ? "-" : `$${x.toFixed(d)}`);
const bps = (x: number | null | undefined) => (x == null ? "-" : `${x >= 0 ? "+" : ""}${x.toFixed(1)} bps`);

async function main() {
  const universe = JSON.parse(await readFile(path.join(process.cwd(), "data", "universe.json"), "utf8")) as Universe;
  const snap = await buildSnapshot(universe, { withQuotes, rwaIds, maxQuotedTokens: rwaIds ? 50 : 15 });
  console.log(`${snap.t}  ${snap.sessionLabel}  (next regular open ${snap.nextRegularOpen})  data: ${snap.dataAccess}\n`);
  for (const a of snap.assets) {
    const f = a.fair;
    console.log(
      `${a.symbol.padEnd(8)} ${a.name.slice(0, 28).padEnd(28)} fair ${usd(f.value).padStart(10)} [${f.method}, ${f.venuesUsed} venues, band ${f.bandBps?.toFixed(1) ?? "-"} bps]`,
    );
    for (const t of a.tokens) {
      const m = t.facts?.multiplier ?? 1;
      const p = t.premiumBps;
      const best = t.pools.find((x) => x.lastTradePremiumBps != null);
      console.log(
        `    ${t.symbol.padEnd(10)} ${t.issuerName.slice(0, 20).padEnd(20)} mult ${m.toFixed(6)}${t.facts?.paused ? " PAUSED" : ""}  ` +
          (p ? `ask ${bps(p.ask)}  bid ${bps(p.bid)}  ` : "") +
          (best ? `last trade ${bps(best.lastTradePremiumBps)} (${best.dex})` : ""),
      );
    }
  }
  for (const w of snap.warnings) console.log(`! ${w}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
