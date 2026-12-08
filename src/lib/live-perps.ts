/**
 * Live perp prices, used only to roll CoinGecko's consensus forward to now (see
 * rollForward in ./fair-value). CoinGecko serves derivative tickers about 11
 * minutes after the fact; these venues are part of that consensus and publish
 * their own prices openly, so their move since the ticker is the market's move.
 *
 * OKX, Gate, Bitget and MEXC answer from a US server; Binance and Bybit block US
 * addresses. One call per venue returns every contract. Keys use CoinGecko's
 * exchange id and symbol, so a live price lines up with its CoinGecko ticker.
 */
import { liveKey, type LivePerp, type LivePerps } from "./fair-value";
import { fetchJson } from "./http";

type Row = [symbol: string, price: number, at: number];

interface Feed {
  exchangeId: string;
  url: string;
  rows(body: unknown, fetchedAt: number): Row[];
}

const list = (x: unknown): Array<Record<string, unknown>> => (Array.isArray(x) ? (x as Array<Record<string, unknown>>) : []);
const data = (b: unknown) => list((b as { data?: unknown } | null)?.data);
const seconds = (ms: unknown, fallback: number) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? Number(ms) / 1000 : fallback);

export const FEEDS: Feed[] = [
  {
    exchangeId: "okex_swap",
    url: "https://www.okx.com/api/v5/market/tickers?instType=SWAP",
    rows: (b, now) => data(b).map((x) => [String(x.instId), Number(x.last), seconds(x.ts, now)]),
  },
  {
    // Gate's tickers carry no time; they are live when fetched.
    exchangeId: "gate_futures",
    url: "https://api.gateio.ws/api/v4/futures/usdt/tickers",
    rows: (b, now) => list(b).map((x) => [String(x.contract), Number(x.last), now]),
  },
  {
    // CoinGecko still uses Bitget's v1 symbols (TSLAUSDT_UMCBL).
    exchangeId: "bitget_futures",
    url: "https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES",
    rows: (b, now) => data(b).map((x) => [`${String(x.symbol)}_UMCBL`, Number(x.lastPr), seconds(x.ts, now)]),
  },
  {
    exchangeId: "mxc_futures",
    url: "https://contract.mexc.com/api/v1/contract/ticker",
    rows: (b, now) => data(b).map((x) => [String(x.symbol), Number(x.lastPrice), seconds(x.timestamp, now)]),
  },
];

/** Parse one venue's response into keyed live prices (exported for tests). */
export function parseFeed(feed: Feed, body: unknown, fetchedAt: number): Map<string, LivePerp> {
  const out = new Map<string, LivePerp>();
  for (const [symbol, price, at] of feed.rows(body, fetchedAt)) {
    if (symbol && Number.isFinite(price) && price > 0 && Number.isFinite(at)) out.set(liveKey(feed.exchangeId, symbol), { price, at });
  }
  return out;
}

const TTL_MS = 20_000;
let cached: { at: number; perps: LivePerps } | null = null;
let inflight: Promise<LivePerps> | null = null;

/** Every venue's live prices, fetched at most every 20 seconds. A venue that fails is simply missing. */
export async function getLivePerps(): Promise<LivePerps> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.perps;
  inflight ??= load().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function load(): Promise<LivePerps> {
  const fetchedAt = Date.now() / 1000;
  const parts = await Promise.all(
    FEEDS.map(async (feed) => {
      try {
        // One quick try: a slow venue is skipped rather than holding up a page or a buy quote.
        return parseFeed(feed, await fetchJson<unknown>(feed.url, { retries: 0, timeoutMs: 3_000 }), fetchedAt);
      } catch {
        return new Map<string, LivePerp>();
      }
    }),
  );
  const perps = new Map(parts.flatMap((m) => [...m]));
  cached = { at: Date.now(), perps };
  return perps;
}
