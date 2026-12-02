/**
 * Runtime configuration, read lazily from process.env so the same code works
 * in Next.js (which loads .env.local itself) and in tsx scripts (which load it
 * with --env-file-if-exists).
 */

export type CoinGeckoPlan = "pro" | "demo" | "public";

export interface CoinGeckoConfig {
  plan: CoinGeckoPlan;
  /** REST base for /simple, /rwas, /derivatives ... */
  restBase: string;
  /** Base for onchain (GeckoTerminal-shaped) endpoints. */
  onchainBase: string;
  /** Auth header for REST calls, if any. */
  headers: Record<string, string>;
  /** Auth header for onchain calls, if any. */
  onchainHeaders: Record<string, string>;
  /** Minimum spacing between calls to the REST host, in ms. */
  restSpacingMs: number;
  /** Minimum spacing between calls to the onchain host, in ms. */
  onchainSpacingMs: number;
  /** Max addresses per onchain "multi" call. */
  onchainMultiLimit: number;
}

export function coingeckoConfig(): CoinGeckoConfig {
  const key = process.env.COINGECKO_API_KEY?.trim() ?? "";
  const requested = (process.env.COINGECKO_API_PLAN?.trim().toLowerCase() ?? "pro") as CoinGeckoPlan;
  const plan: CoinGeckoPlan = key ? (requested === "demo" ? "demo" : "pro") : "public";

  if (plan === "pro") {
    return {
      plan,
      restBase: "https://pro-api.coingecko.com/api/v3",
      onchainBase: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: { "x-cg-pro-api-key": key },
      onchainHeaders: { "x-cg-pro-api-key": key },
      // Analyst plan: 500 calls/min. Stay well under it.
      restSpacingMs: 150,
      onchainSpacingMs: 150,
      onchainMultiLimit: 30,
    };
  }

  // Demo keys and keyless access both use the public hosts. Onchain data comes
  // from the public GeckoTerminal API (same JSON:API shape as CoinGecko's
  // /onchain endpoints, 30 calls/min).
  return {
    plan,
    restBase: "https://api.coingecko.com/api/v3",
    onchainBase: "https://api.geckoterminal.com/api/v2",
    headers: plan === "demo" ? { "x-cg-demo-api-key": key } : {},
    onchainHeaders: {},
    restSpacingMs: plan === "demo" ? 2_100 : 4_500,
    onchainSpacingMs: 3_000,
    onchainMultiLimit: 30,
  };
}

export function solanaRpcUrl(): string {
  return process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
}

export function recorderIntervalSec(): number {
  const n = Number(process.env.RECORDER_INTERVAL_SEC);
  return Number.isFinite(n) && n >= 30 ? n : 180;
}

/** USD stablecoins on Solana that we price at exactly $1 when they are a pool's quote token. */
export const USD_STABLE_MINTS: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "PYUSD",
  "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH": "USDG",
};

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
