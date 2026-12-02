/**
 * Builds data/universe.json: every RWA (stock, ETF, commodity) that has a
 * Solana token with real DEX liquidity, with its tokens by issuer and their
 * main pools.
 *
 *   npm run discover -- --min-liquidity 25000
 *
 * Works keyless (slow, ~10 min) or with an Analyst key (fast).
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chunk } from "../src/lib/http";
import {
  getRwa,
  getRwaIssuer,
  getTokenPools,
  getTokensMulti,
  listDerivativeUnderlyings,
  listRwaIssuers,
  listRwas,
  stripNetwork,
  type OnchainPool,
  type RwaDetail,
} from "../src/lib/coingecko";
import { coingeckoConfig, USD_STABLE_MINTS, WSOL_MINT } from "../src/lib/config";
import type { Universe, UniverseAsset, UniversePool, UniverseToken } from "../src/lib/universe";

const args = process.argv.slice(2);
const argValue = (name: string, fallback: number) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fallback;
};
const MIN_TOKEN_LIQ = argValue("--min-liquidity", 25_000);
const MIN_POOL_LIQ = argValue("--min-pool-liquidity", 2_000);
const MAX_POOLS_PER_TOKEN = 8;
const MAX_OTHER_POOLS_PER_TOKEN = 3;

const log = (...m: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...m);

/** Disk cache so a rate-limited or interrupted run resumes where it stopped. */
const CACHE_DIR = path.join(process.cwd(), "data", ".cache");
const CACHE_MAX_AGE_MS = 12 * 3600 * 1000;
async function cached<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const file = path.join(CACHE_DIR, `${name.replace(/[^a-z0-9._-]/gi, "_")}.json`);
  try {
    if (Date.now() - (await stat(file)).mtimeMs < CACHE_MAX_AGE_MS) return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    // not cached yet
  }
  const value = await fn();
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(value));
  return value;
}

interface Candidate {
  mint: string;
  coinId: string;
  symbol: string;
  name: string;
  issuerId: string;
  issuerName: string;
}

function normalizeName(name: string): string {
  return name
    .replace(/\(.*?\)/g, " ")
    .replace(/-\s*backpack securities/i, " ")
    .replace(/\b(xstocks?|bstocks?|prestocks?|tokenized stock|tokenized|ondo|token)\b/gi, " ")
    .replace(/[•·]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function symbolCandidates(symbol: string): string[] {
  const s = symbol.toLowerCase();
  const out = new Set([s]);
  for (const suffix of ["x", "on", "b"]) if (s.endsWith(suffix) && s.length > suffix.length) out.add(s.slice(0, -suffix.length));
  return [...out];
}

async function main() {
  const cfg = coingeckoConfig();
  log(`CoinGecko access: ${cfg.plan}. Min token liquidity $${MIN_TOKEN_LIQ.toLocaleString()}`);

  // 1. Every issuer's tokens that live on Solana.
  const issuers = await cached("issuers", () => listRwaIssuers());
  log(`${issuers.length} RWA issuers`);
  const byMint = new Map<string, Candidate>();
  for (const [i, iss] of issuers.entries()) {
    try {
      const detail = await cached(`issuer-${iss.id}`, () => getRwaIssuer(iss.id));
      let n = 0;
      for (const t of detail.tokens ?? []) {
        const mint = t.platforms?.solana;
        if (!mint || byMint.has(mint)) continue;
        byMint.set(mint, { mint, coinId: t.id, symbol: t.symbol, name: t.name, issuerId: iss.id, issuerName: iss.name });
        n++;
      }
      log(`[${i + 1}/${issuers.length}] ${iss.name}: ${n} Solana tokens`);
    } catch (err) {
      log(`issuer ${iss.id} failed: ${(err as Error).message}`);
    }
  }
  log(`${byMint.size} Solana stock/RWA tokens found`);

  // 2. Liquidity and top pools for each token (onchain data), cached per batch.
  const tokens: Awaited<ReturnType<typeof getTokensMulti>>["tokens"] = [];
  const pools: OnchainPool[] = [];
  const batches = chunk([...byMint.keys()].sort(), 30);
  for (const [i, batch] of batches.entries()) {
    const res = await cached(`tokens-${i}-${batch[0]}`, () => getTokensMulti("solana", batch));
    tokens.push(...res.tokens);
    pools.push(...res.pools);
    if ((i + 1) % 10 === 0 || i === batches.length - 1) log(`liquidity: ${i + 1}/${batches.length} batches`);
  }
  const poolsById = new Map<string, OnchainPool>(pools.map((p) => [p.id, p]));
  const liquid: Array<{ cand: Candidate; liquidityUsd: number; decimals: number; pools: UniversePool[] }> = [];
  for (const t of tokens) {
    const mint = t.attributes.address;
    const cand = byMint.get(mint);
    const liq = Number(t.attributes.total_reserve_in_usd ?? 0);
    if (!cand || !(liq >= MIN_TOKEN_LIQ)) continue;
    // The batch call only includes each token's top pool; fetch the full list
    // so off-price pools on other DEXes show up too.
    let candidates: OnchainPool[] = (t.relationships?.top_pools?.data ?? [])
      .map((ref) => poolsById.get(ref.id))
      .filter((p): p is OnchainPool => !!p);
    try {
      candidates = await cached(`pools-${mint}`, () => getTokenPools("solana", mint));
    } catch (err) {
      log(`pools for ${cand.symbol} failed, keeping top pool only: ${(err as Error).message}`);
    }
    const tokenPools: UniversePool[] = candidates
      .map((p) => ({
        address: p.attributes.address,
        name: p.attributes.name,
        dex: p.relationships.dex.data.id,
        baseMint: stripNetwork(p.relationships.base_token.data.id),
        quoteMint: stripNetwork(p.relationships.quote_token.data.id),
        reserveUsd: Number(p.attributes.reserve_in_usd ?? 0),
      }))
      .filter((p) => p.reserveUsd >= MIN_POOL_LIQ)
      .sort((a, b) => b.reserveUsd - a.reserveUsd);
    // Pools priced in USD stablecoins or SOL are what we can compare with fair
    // value; keep a few other pairs (stock/stock, memecoin "stonks") for context.
    const isPriced = (p: UniversePool) => {
      const counter = p.baseMint === mint ? p.quoteMint : p.baseMint;
      return counter in USD_STABLE_MINTS || counter === WSOL_MINT;
    };
    const keptPools = [
      ...tokenPools.filter(isPriced).slice(0, MAX_POOLS_PER_TOKEN),
      ...tokenPools.filter((p) => !isPriced(p)).slice(0, MAX_OTHER_POOLS_PER_TOKEN),
    ];
    liquid.push({ cand, liquidityUsd: liq, decimals: t.attributes.decimals, pools: keptPools });
  }
  liquid.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  log(`${liquid.length} tokens with >= $${MIN_TOKEN_LIQ.toLocaleString()} liquidity`);

  // 3. Map each token to the RWA it tracks, confirmed against /rwas/{id}.
  const rwas = await cached("rwas-list", () => listRwas());
  const bySymbol = new Map<string, string[]>();
  const byName = new Map<string, string[]>();
  for (const r of rwas) {
    bySymbol.set(r.symbol.toLowerCase(), [...(bySymbol.get(r.symbol.toLowerCase()) ?? []), r.id]);
    const n = normalizeName(r.name);
    byName.set(n, [...(byName.get(n) ?? []), r.id]);
  }
  const rwaDetails = new Map<string, RwaDetail>();
  const mintToRwa = new Map<string, string>();
  const fetchRwa = async (id: string) => {
    if (rwaDetails.has(id)) return rwaDetails.get(id)!;
    const d = await cached(`rwa-${id}`, () => getRwa(id));
    rwaDetails.set(id, d);
    for (const tok of d.tokens ?? []) {
      const m = tok.platforms?.solana;
      if (m && !mintToRwa.has(m)) mintToRwa.set(m, id);
    }
    return d;
  };

  const unmapped: string[] = [];
  for (const [i, { cand }] of liquid.entries()) {
    if (mintToRwa.has(cand.mint)) continue;
    const ids = new Set<string>();
    for (const s of symbolCandidates(cand.symbol)) for (const id of bySymbol.get(s) ?? []) ids.add(id);
    for (const id of byName.get(normalizeName(cand.name)) ?? []) ids.add(id);
    if (ids.size === 0) {
      // Fallback: an RWA whose whole name appears as a word in the token name
      // ("PAX Gold" -> "gold"). Longest names first; every guess is confirmed below.
      const words = ` ${normalizeName(cand.name)} `;
      [...byName.entries()]
        .filter(([n]) => n.length >= 3 && words.includes(` ${n} `))
        .sort((a, b) => b[0].length - a[0].length)
        .slice(0, 5)
        .forEach(([, rwaIds]) => rwaIds.forEach((id) => ids.add(id)));
    }
    for (const id of ids) {
      try {
        await fetchRwa(id);
      } catch (err) {
        log(`rwa ${id} failed: ${(err as Error).message}`);
      }
      if (mintToRwa.has(cand.mint)) break;
    }
    log(`[${i + 1}/${liquid.length}] ${cand.symbol} -> ${mintToRwa.get(cand.mint) ?? "UNMAPPED"}`);
    if (!mintToRwa.has(cand.mint)) unmapped.push(`${cand.symbol} (${cand.name}, ${cand.issuerName}) ${cand.mint}`);
  }

  // 4. Which RWAs have perpetual futures (our 24/7 fair-value source)?
  let perpIds = new Set<string>();
  try {
    const und = await cached("derivative-underlyings", () => listDerivativeUnderlyings());
    perpIds = new Set(und.filter((u) => u.underlying_type === "rwa").map((u) => u.id));
  } catch (err) {
    log(`underlyings list failed, falling back to RWA perps data: ${(err as Error).message}`);
  }

  // 5. Assemble.
  const assets = new Map<string, UniverseAsset>();
  for (const { cand, liquidityUsd, decimals, pools: tokenPools } of liquid) {
    const rwaId = mintToRwa.get(cand.mint);
    if (!rwaId) continue;
    const d = rwaDetails.get(rwaId)!;
    const asset =
      assets.get(rwaId) ??
      ({
        rwaId,
        symbol: d.symbol.toUpperCase(),
        name: d.name,
        assetType: d.asset_type,
        image: d.image?.small ?? d.image?.thumb ?? null,
        hasPerps:
          perpIds.has(rwaId) || (d.perps_market_data?.open_interest_24h ?? 0) > 0 || (d.perps_market_data?.volume_24h ?? 0) > 0,
        liquidityUsd: 0,
        tokens: [],
      } satisfies UniverseAsset);
    const issuer = d.tokens?.find((t) => t.platforms?.solana === cand.mint)?.issuer_details;
    const token: UniverseToken = {
      mint: cand.mint,
      coinId: cand.coinId,
      symbol: cand.symbol.toUpperCase() === cand.symbol ? cand.symbol : cand.symbol,
      name: cand.name,
      issuerId: issuer?.id ?? cand.issuerId,
      issuerName: issuer?.name ?? cand.issuerName,
      decimals,
      liquidityUsd,
      pools: tokenPools,
    };
    asset.tokens.push(token);
    asset.liquidityUsd += liquidityUsd;
    assets.set(rwaId, asset);
  }

  const universe: Universe = {
    generatedAt: new Date().toISOString(),
    minTokenLiquidityUsd: MIN_TOKEN_LIQ,
    assets: [...assets.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd),
  };
  const file = path.join(process.cwd(), "data", "universe.json");
  await writeFile(file, JSON.stringify(universe, null, 2) + "\n");
  log(
    `Wrote ${universe.assets.length} assets (${universe.assets.filter((a) => a.hasPerps).length} with perps) to ${path.relative(process.cwd(), file)}`,
  );
  if (unmapped.length) log(`Unmapped tokens (${unmapped.length}):\n  ${unmapped.join("\n  ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
