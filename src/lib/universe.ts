/**
 * The tracked universe: every tokenized stock / ETF / commodity that has a
 * Solana token with real DEX liquidity, grouped by the asset it tracks.
 * Built by `npm run discover` (scripts/discover.ts) from CoinGecko's RWA and
 * onchain endpoints, and committed as data/universe.json.
 */
import universeJson from "../../data/universe.json";

export interface UniversePool {
  address: string;
  name: string;
  dex: string;
  baseMint: string;
  quoteMint: string;
  reserveUsd: number;
}

export interface UniverseToken {
  mint: string;
  coinId: string;
  symbol: string;
  name: string;
  issuerId: string;
  issuerName: string;
  decimals: number | null;
  liquidityUsd: number;
  pools: UniversePool[];
}

export interface UniverseAsset {
  rwaId: string;
  symbol: string;
  name: string;
  assetType: string;
  image: string | null;
  hasPerps: boolean;
  liquidityUsd: number;
  tokens: UniverseToken[];
}

export interface Universe {
  generatedAt: string;
  minTokenLiquidityUsd: number;
  assets: UniverseAsset[];
}

export function loadUniverse(): Universe {
  return universeJson as Universe;
}

export function findAsset(universe: Universe, rwaId: string): UniverseAsset | undefined {
  return universe.assets.find((a) => a.rwaId === rwaId);
}
