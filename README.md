# Fairmark

**What every tokenized stock on Solana is really worth, right now.**

Tokenized stocks (xStocks, Ondo, Backpack Securities, PreStocks…) trade 24/7 on Solana. The stock market doesn't. Fairmark gives every stock token a fair value per share around the clock and shows how far the price you can actually get on Solana is from it.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (CoinGecko API × Superteam), Trading & Financial Markets track. All code was written from 1 Dec 2026.

## Why this is harder than it looks

A naive "premium tracker" compares a DEX price with the stock price. On 1 Dec 2026, during US market hours, that said **SPYx was 1.26% overpriced**. It wasn't:

1. **Dividend multiplier.** xStocks, Ondo and Backpack mints use Solana's Token-2022 *scaled UI amount* extension. Reinvested dividends raise a multiplier on the mint (SPYx: `1.00747` since 31 Oct). Swaps and pool reserves use raw amounts, so one raw SPYx is worth 1.00747 SPY shares. That alone is ~75 bps of the "premium".
2. **Off-peg USDC in indexer prices.** Indexers price each pool's USDC at their own USD estimate ($1.002–$1.005 that day), inflating USD prices.
3. **Last trade ≠ executable price.** A pool's last trade includes fees and direction. A real Jupiter round-trip quote, adjusted for the multiplier, put SPYx **within ~3 bps** of fair value per share.

Fairmark handles all three.

## How it works

| Step | What we do |
|---|---|
| Universe | Every RWA issuer's tokens from CoinGecko (`/rwas/issuers/{id}`), filtered to Solana mints with real DEX liquidity (`/onchain/.../tokens/multi`), each mapped to the stock it tracks (`/rwas/{id}`). |
| Fair value | Every perpetual future on the stock across venues (`/derivatives?rwa_ids=`). Regular US session: median of the venues' index prices. Any other time: open-interest-weighted median of perp prices. Perps on a *token* (CoinGecko tags them with a `coin_id`, e.g. XAUT or TSLAx perps) are left out so fair value isn't circular. The 25th–75th percentile band shows how much venues agree. |
| Per share | Token-2022 mint read from Solana: the multiplier in force (and any scheduled change), pause state, permanent delegate. Per-share price = raw-token price ÷ multiplier. |
| Units | xStocks, Backpack and Ondo tokens are one share each; gold tokens are one troy ounce, except gram tokens (VNXAU), which are converted. Pre-IPO tokens (PreStocks, Tessera) use issuer-specific share ratios, so they are shown without a premium. Anything more than 10% from fair value is flagged as a probable unit mismatch and kept out of rankings. Pools with no trades in 24h are marked stale. |
| Executable premium | Jupiter quote for a $1,000 buy and the matching sell: ask, bid and mid per share vs fair value, in basis points. |
| Session clock | NYSE calendar with holidays, early closes and the 24/5 overnight session, so the app knows when stock tokens are the only live market. |

## How the CoinGecko API is used

- **RWA endpoints**: `/rwas/issuers/list`, `/rwas/issuers/{id}`, `/rwas/list`, `/rwas/{id}?tokens=true&perps_market_data=true` to find every Solana token of every stock, by issuer.
- **Derivatives**: `/derivatives?rwa_ids=…&contract_type=perpetual` (filters added Nov 2026) for perp price, index, funding and open interest per venue; `/derivatives/underlyings/list` to know which assets have perps.
- **Onchain**: `/onchain/networks/solana/tokens/multi/{mints}?include=top_pools` for liquidity and pools; `/onchain/networks/solana/pools/multi/{pools}` for live pool data.
- **Simple price**: SOL/USD for SOL-quoted pools.

Without a key the app falls back to the public API and the public GeckoTerminal API (same response shape, lower limits). With the hackathon Analyst key it uses `pro-api.coingecko.com` for everything.

Data is attributed as "Data by CoinGecko API" wherever it appears.

## How Solana is used

- Reads Token-2022 mint accounts (`getMultipleAccounts`, `jsonParsed`) for `scaledUiAmountConfig`, `pausableConfig`, `permanentDelegate`, `transferHook` and `defaultAccountState`.
- Prices are executable Solana swaps quoted through Jupiter (USDC ↔ stock token, raw amounts).
- All markets tracked are Solana DEX pools (Raydium, Orca, Meteora, Phoenix and others).

## Run it

Requires Node 22+ (developed on Node 26).

```bash
npm install
cp .env.example .env.local      # add your CoinGecko key (optional but much faster)
npm run discover                # builds data/universe.json (already committed; rerun to refresh)
npm run record                  # records a snapshot every 3 minutes into data/recordings/
npm run dev                     # http://localhost:3000
```

Other scripts:

```bash
npm test                         # unit tests: market hours, mint parsing, fair value, pricing
npm run snapshot -- --quotes     # print one snapshot in the terminal
npm run snapshot -- --asset tesla --quotes
```

The board reads the recorder's latest snapshot when it is fresh (it carries executable quotes for every token). Without a running recorder it computes fair values live and shows indicative last-trade premiums. Stock pages always quote live.

## Project layout

```
src/lib/coingecko.ts      CoinGecko + onchain client
src/lib/fair-value.ts     fair value from perps
src/lib/solana/mint.ts    Token-2022 mint facts
src/lib/jupiter.ts        executable two-sided quotes
src/lib/market-hours.ts   NYSE session clock
src/lib/snapshot.ts       puts it all together
scripts/discover.ts       builds the universe
scripts/recorder.ts       records history
src/app/                  Next.js 16 app (board + stock pages)
```

## Status

Scaffold: data engine, recorder and read-only board are working. Next: buy-at-fair execution with a premium guard, positions marked to fair value, Kamino "shadow health" for stock-backed loans, alerts.

Fair values, premiums and labels are Fairmark calculations, not CoinGecko fields. Nothing here is investment advice.
