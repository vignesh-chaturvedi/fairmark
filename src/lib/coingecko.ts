/**
 * Thin CoinGecko API client for the endpoints Fairmark uses.
 * Works with an Analyst/Pro key (pro-api), a Demo key, or keyless (public API
 * plus the public GeckoTerminal API for onchain data). See config.ts.
 */
import { coingeckoConfig } from "./config";
import { chunk, fetchJson } from "./http";

type Params = Record<string, string | number | boolean | undefined>;

function buildUrl(base: string, path: string, params: Params = {}): string {
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  return url.toString();
}

async function rest<T>(path: string, params?: Params): Promise<T> {
  const cfg = coingeckoConfig();
  return fetchJson<T>(buildUrl(cfg.restBase, path, params), {
    headers: cfg.headers,
    spacingMs: cfg.restSpacingMs,
  });
}

async function onchain<T>(path: string, params?: Params): Promise<T> {
  const cfg = coingeckoConfig();
  return fetchJson<T>(buildUrl(cfg.onchainBase, path, params), {
    headers: cfg.onchainHeaders,
    spacingMs: cfg.onchainSpacingMs,
  });
}

// ---------- RWA (tokenized stocks, ETFs, commodities) ----------

export interface RwaListItem {
  id: string;
  symbol: string;
  name: string;
  asset_type: "stock" | "etf" | "commodity" | string;
}

export interface RwaToken {
  id: string; // also a CoinGecko coin id
  symbol: string;
  name: string;
  platforms: Record<string, string>;
  issuer_details?: { id: string; name: string };
  perps_market_data?: { volume_24h: number | null; open_interest_24h: number | null };
}

export interface RwaDetail extends RwaListItem {
  image?: { thumb?: string; small?: string; large?: string };
  web_slug?: string;
  tokens?: RwaToken[];
  tokenized_market_data?: {
    current_price: number | null;
    market_cap: number | null;
    total_volume: number | null;
    price_change_percentage_24h: number | null;
  };
  perps_market_data?: { volume_24h: number | null; open_interest_24h: number | null };
}

export interface RwaIssuer {
  id: string;
  name: string;
  market_cap?: number | null;
  volume_24h?: number | null;
  tokens?: Array<Omit<RwaToken, "issuer_details" | "perps_market_data">>;
}

export const listRwas = () => rest<RwaListItem[]>("/rwas/list");

export const getRwa = (id: string) =>
  rest<RwaDetail>(`/rwas/${encodeURIComponent(id)}`, {
    tokens: true,
    tokenized_market_data: true,
    perps_market_data: true,
  });

export const listRwaIssuers = () => rest<Array<{ id: string; name: string }>>("/rwas/issuers/list");

export const getRwaIssuer = (id: string) => rest<RwaIssuer>(`/rwas/issuers/${encodeURIComponent(id)}`);

// ---------- Derivatives (24/7 perpetual futures on stocks) ----------

export interface DerivativeTicker {
  market: string;
  symbol: string;
  index_id: string;
  coin_id: string | null;
  rwa_id: string | null;
  exchange_id: string;
  price: string; // CoinGecko returns this as a string
  price_percentage_change_24h: number | null;
  contract_type: "perpetual" | "futures" | string;
  index: number | null;
  basis: number | null;
  spread: number | null;
  funding_rate: number | null;
  open_interest: number | null; // USD
  volume_24h: number | null; // USD
  last_traded_at: number | null; // unix seconds
  expired_at: number | null;
}

/**
 * All derivative tickers for the given RWAs (uses the Nov 2026 `rwa_ids`
 * filter). Pages through results; 25 ids per request keeps URLs short.
 */
export async function getDerivativesForRwas(rwaIds: string[]): Promise<DerivativeTicker[]> {
  const out: DerivativeTicker[] = [];
  for (const ids of chunk([...new Set(rwaIds)], 25)) {
    for (let page = 1; page <= 20; page++) {
      const rows = await rest<DerivativeTicker[]>("/derivatives", {
        rwa_ids: ids.join(","),
        contract_type: "perpetual",
        order: "open_interest_desc",
        per_page: 250,
        page,
      });
      out.push(...rows);
      if (rows.length < 250) break;
    }
  }
  return out;
}

export const listDerivativeUnderlyings = () =>
  rest<Array<{ id: string; symbol: string; name: string; underlying_type: "coin" | "rwa" }>>(
    "/derivatives/underlyings/list",
  );

// ---------- Simple price ----------

export const getSimplePrice = (ids: string[]) =>
  rest<Record<string, { usd: number }>>("/simple/price", { ids: ids.join(","), vs_currencies: "usd" });

// ---------- Onchain (GeckoTerminal-shaped JSON:API) ----------

export interface OnchainPool {
  id: string; // "solana_<address>"
  type: "pool";
  attributes: {
    address: string;
    name: string;
    pool_created_at: string | null;
    base_token_price_usd: string | null;
    quote_token_price_usd: string | null;
    base_token_price_quote_token: string | null;
    quote_token_price_base_token: string | null;
    reserve_in_usd: string | null;
    volume_usd?: Record<string, string | null>;
    transactions?: Record<string, { buys: number; sells: number }>;
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}

export interface OnchainToken {
  id: string;
  type: "token";
  attributes: {
    address: string;
    name: string;
    symbol: string;
    decimals: number;
    image_url: string | null;
    coingecko_coin_id: string | null;
    price_usd: string | null;
    total_reserve_in_usd: string | null;
    volume_usd?: Record<string, string | null>;
  };
  relationships?: { top_pools?: { data: Array<{ id: string }> } };
}

/** Token data for many mints, with each token's top pools included. */
export async function getTokensMulti(
  network: string,
  addresses: string[],
): Promise<{ tokens: OnchainToken[]; pools: OnchainPool[] }> {
  const cfg = coingeckoConfig();
  const tokens: OnchainToken[] = [];
  const pools: OnchainPool[] = [];
  for (const batch of chunk(addresses, cfg.onchainMultiLimit)) {
    const res = await onchain<{ data: OnchainToken[]; included?: OnchainPool[] }>(
      `/networks/${network}/tokens/multi/${batch.join(",")}`,
      { include: "top_pools" },
    );
    tokens.push(...res.data);
    pools.push(...(res.included ?? []).filter((x) => x.type === "pool"));
  }
  return { tokens, pools };
}

/** Top pools for one token (up to 20 per page), most liquid first. */
export async function getTokenPools(network: string, address: string): Promise<OnchainPool[]> {
  const res = await onchain<{ data: OnchainPool[] }>(`/networks/${network}/tokens/${address}/pools`, { page: 1 });
  return res.data;
}

/** Live data for many pools. */
export async function getPoolsMulti(network: string, addresses: string[]): Promise<OnchainPool[]> {
  const cfg = coingeckoConfig();
  const pools: OnchainPool[] = [];
  for (const batch of chunk(addresses, cfg.onchainMultiLimit)) {
    const res = await onchain<{ data: OnchainPool[] }>(`/networks/${network}/pools/multi/${batch.join(",")}`);
    pools.push(...res.data);
  }
  return pools;
}

/** "solana_<address>" -> "<address>" */
export function stripNetwork(id: string): string {
  const i = id.indexOf("_");
  return i === -1 ? id : id.slice(i + 1);
}
