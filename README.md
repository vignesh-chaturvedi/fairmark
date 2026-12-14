# Fairmark

**What every tokenized stock on Solana is really worth, right now.**

Tokenized stocks (xStocks, Ondo, Backpack Securities, PreStocks…) trade 24/7 on Solana. The stock market doesn't. Fairmark gives every stock token a fair value per share around the clock and shows how far the price you can actually get on Solana is from it.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (CoinGecko API × Superteam), Trading & Financial Markets track. All code was written from 1 Dec 2026.

**Live:** https://104-197-33-231.sslip.io (recording around the clock since 2 Dec 2026)

**Demo video (2:50):** https://youtu.be/Pbch-TTPvj0

![The board: a market map of every stock with Solana liquidity, each tile sized by its liquidity and coloured by how far its cheapest Solana token trades from fair value (blue cheap, orange rich)](docs/screenshots/board.png)

## For judges

Start with the [2:50 demo video](https://youtu.be/Pbch-TTPvj0). The live app has been recording since 2 Dec 2026, so its history charts and US-open scorecard are filled in; a fresh local copy starts with none. Four places to look:

1. **[The board](https://104-197-33-231.sslip.io):** every stock token on Solana against its 24/7 fair value. A tile's colour is based on the midpoint of $1,000 Jupiter buy and sell quotes per share versus fair value.
2. **[Tesla](https://104-197-33-231.sslip.io/stock/tesla):** fair value around the clock against the last close. By 6:59 am New York time on Monday 7 Dec, fair value was down 9.8%. The opening reading was down 11.4%. The scorecard below grades every US open; [the track record](#fair-value-before-the-bell) sums them up.
3. **Buy at fair** (on any stock page): press *Get price* without a wallet. Compare quotes per share and check the worst possible fill against your limit. If the best quote exceeds the limit, Fairmark shows why it refuses the trade.
4. **[Positions](https://104-197-33-231.sslip.io/positions):** any Solana wallet's stock tokens valued at fair value, and Kamino loans backed by them re-marked at fair value while lenders' oracles sit on the last close.

Run it yourself (Node 22+):

```bash
git clone https://github.com/vignesh-chaturvedi/fairmark && cd fairmark
npm install
npm test                       # unit tests, no keys needed
cp .env.example .env.local     # set COINGECKO_API_KEY: an Analyst/Pro key (COINGECKO_API_PLAN=pro) or a free Demo key (=demo)
npm run dev                    # open http://localhost:3000
npm run record                 # optional, second terminal: quotes up to 50 tokens by default and builds history
```

## Why this is harder than it looks

A naive "premium tracker" compares a DEX price with the stock price. On 1 Dec 2026, during US market hours, that said **SPYx was 1.26% overpriced**. It wasn't:

1. **Dividend multiplier.** xStocks, Ondo and Backpack mints use Solana's Token-2022 *scaled UI amount* extension. Reinvested dividends raise a multiplier on the mint (SPYx: `1.00747` since 31 Oct). Swaps and pool reserves use raw amounts, so one raw SPYx is worth 1.00747 SPY shares. That alone is ~75 bps of the "premium".
2. **Off-peg USDC in indexer prices.** Indexers price each pool's USDC at their own USD estimate ($1.002–$1.005 that day), inflating USD prices.
3. **Last trade ≠ executable price.** A pool's last trade includes fees and direction. A real Jupiter round-trip quote, adjusted for the multiplier, put SPYx **within ~3 bps** of fair value per share.

Fairmark handles all three.

One more trap showed up in the recordings: **fair value arrives late.** CoinGecko's perp prices are about 11 minutes old when served (every ticker's last trade is 10+ minutes back), while Jupiter quotes are live. When Tesla fell before the open on 7 Dec 2026, its Solana tokens had repriced by Fairmark's 6:47 am (New York) reading and fair value only followed at 6:59, so for those 12 minutes a naive premium showed a 9.5% discount that wasn't there. Fairmark's history compares each quote with the fair value for the same moment (the reading 12 minutes later), which cuts the typical stock's average recorded premium from 20 to 16 bps (median of 38 stocks, 2 to 12 Dec). Live, Fairmark brings the consensus up to date instead: it moves CoinGecko's number by how far four of the venues in it (OKX, Gate, Bitget and MEXC, through their public APIs) have moved since their CoinGecko tickers, and shows how old CoinGecko's data was and how much that changed it.

![SPYx (xStocks) and SPY (Backpack Securities) side by side: per-share buy and sell prices from Jupiter quotes, and each mint's dividend multiplier and issuer controls read from Solana](docs/screenshots/tokens.png)

## How it works

| Step | What we do |
|---|---|
| Universe | Every RWA issuer's tokens from CoinGecko (`/rwas/issuers/{id}`), filtered to Solana mints with real DEX liquidity (`/onchain/.../tokens/multi`), each mapped to the stock it tracks (`/rwas/{id}`). |
| Fair value | Every perpetual future on the stock across venues (`/derivatives?rwa_ids=`). Regular US session: median of the venues' index prices. Any other time: open-interest-weighted median of perp prices. Perps on a *token* (CoinGecko tags them with a `coin_id`, e.g. XAUT or TSLAx perps) are left out so fair value isn't circular. The 25th–75th percentile band shows how much venues agree. CoinGecko's tickers are about 11 minutes old, so the session rule is the one in force when they were taken (right after the bell they still show the pre-market), and the result is brought up to date by the median move since then of the same venues' own contracts on OKX, Gate, Bitget and MEXC (Binance and Bybit block US servers). Venues whose ticker is from another moment, or whose move disagrees with the others, are left out. |
| Per share | Token-2022 mint read from Solana: the multiplier in force (and any scheduled change), pause state, permanent delegate. Per-share price = raw-token price ÷ multiplier. |
| Units | xStocks, Backpack and Ondo tokens are one share each; gold tokens are one troy ounce, except gram tokens (VNXAU), which are converted. Pre-IPO tokens (PreStocks, Tessera) use issuer-specific share ratios, so they are shown without a premium. Anything more than 10% from fair value is flagged as a probable unit mismatch and kept out of rankings. Pools with no trades in 24h are marked stale. |
| Executable premium | Jupiter quote for a $1,000 buy and the matching sell: ask, bid and mid per share vs fair value, in basis points. |
| Session clock | NYSE calendar with holidays, early closes and the 24/5 overnight session, so the app knows when stock tokens are the only live market. |
| Market map | The board draws every priced stock as a tile: size is its Solana liquidity, colour is its cheapest token's executable premium (blue cheap, orange rich, neutral within ±15 bps, darker past 30 and 60). Stocks with only a last trade stay grey, so colour always means a real quote. The full table sits below. Each stock page shows where every token's sell and buy prices sit against fair value. |
| Fair value history | Each stock page charts fair value per share since recording began on 2 Dec 2026 (or the last 3 or 7 days) against the last US close, the only price a quote that updates in US hours can show while the market is shut. The shaded gap is the move the next open has to catch up. A scorecard for every US open gives the gap, how far fair value just before the bell was from the opening price, and how long before the bell it had moved more than halfway. |
| Premium history | The recorder appends every stock's fair value and per-token premiums (ask and bid vs fair value) every 4 minutes. Each stock page charts them per issuer token over the same range, with US-closed hours marked under the axis, plus the regular-session vs US-closed averages: is this token consistently rich or cheap, and does that change when the stock market shuts? Each quote is compared with the fair value for the same moment (see "fair value arrives late" above). |
| Positions | For any wallet: every stock token valued at fair value 24/7, the USDC a real full-size sell on Solana would return right now (Jupiter), and PnL at fair. Share counts are raw balance × the onchain multiplier, matching what wallets display (CoinGecko reports raw balances). |
| Shadow health | Kamino loans backed by stock tokens (xStocks, Sentora xStocks and Backpack markets). Lenders' stock oracles hold the last close while US markets are shut; Fairmark re-marks that collateral at 24/7 fair value and recomputes health with Kamino's own rule (debt vs Σ collateral × liquidation LTV). It shows health at the lender's prices vs at fair, each stock's liquidation price, and how far all stocks can fall together before liquidation. |

### Fair value before the bell

![Tesla, 2 to 12 Dec 2026: fair value around the clock against the last US close. On Monday 7 Dec fair value fell 9.8% at 6:59 am New York time, two and a half hours before the bell, and Tesla opened 11.4% below Friday's close. Below the chart, the scorecard for each US open](docs/screenshots/fair-value.png)

Across 380 US opens from 3 to 11 Dec 2026 (76 assets, 7 trading days), assets opened a median 1.18% away from their previous close. Fairmark's fair value just before the bell was a median 0.55% from the opening price, less than half as far, and nearer to it than the close at 271 of the 380. The opening price is Fairmark's first reading that reflects the opening trades: about 12 minutes after 9:30 on 3 to 7 Dec, given CoinGecko's 11-minute data delay, and a minute or two after 9:30 since 8 Dec, when fair value started being brought up to date live.

## How the CoinGecko API is used

- **RWA endpoints**: `/rwas/issuers/list`, `/rwas/issuers/{id}`, `/rwas/list`, `/rwas/{id}?tokens=true&perps_market_data=true` to find every Solana token of every stock, by issuer.
- **Derivatives**: `/derivatives?rwa_ids=…&contract_type=perpetual` (filters added Nov 2026) for perp price, index, funding and open interest per venue; `/derivatives/underlyings/list` to know which assets have perps.
- **Onchain**: `/onchain/networks/solana/tokens/multi/{mints}?include=top_pools` for liquidity and pools; `/onchain/networks/solana/pools/multi/{pools}` for live pool data.
- **Wallets** (Solana support added 1 Dec 2026): `/onchain/wallets/{address}/balances?networks=solana` finds every stock token a wallet holds, and `/onchain/wallets/{address}/pnl?networks=solana` gives realized and unrealized PnL from its DEX trades. Fairmark keeps CoinGecko's cost basis and re-marks it at fair value.
- **Simple price**: SOL/USD for SOL-quoted pools.

Without a key the app falls back to the public API and the public GeckoTerminal API (same response shape, lower limits). With the hackathon Analyst key it uses `pro-api.coingecko.com` for everything.

Every panel that shows CoinGecko data carries a "Powered by CoinGecko API" link (per CoinGecko's attribution guide), next to credits for Jupiter quotes, Kamino loan data and Solana mint reads; the footer repeats it.

## How Solana is used

- **Buy at fair.** Connect any Wallet Standard wallet (Phantom, Solflare, Backpack) and buy a stock with USDC. Fairmark quotes every issuer's token through Jupiter, picks the cheapest per share, and sets the swap's slippage so the **onchain minimum output** caps the worst fill at fair value + your limit (10/25/50 bps). Before building the transaction the server re-checks the quote against fair value *now*; if the market moves past the limit before the transaction lands, it fails instead of filling. Your wallet signs; Fairmark never holds funds.
- Reads Token-2022 mint accounts (`getMultipleAccounts`, `jsonParsed`) for `scaledUiAmountConfig`, `pausableConfig`, `permanentDelegate`, `transferHook` and `defaultAccountState`. Paused tokens can't be bought.
- Prices are executable Solana swaps quoted through Jupiter (USDC ↔ stock token, raw amounts).
- All markets tracked are Solana DEX pools (Raydium, Orca, Meteora, Phoenix and others).

![Tesla: where each TSLA token's sell and buy prices sit against fair value, both tokens' premium history, and buy at fair picking the cheaper token with the worst fill capped at fair value + 25 bps](docs/screenshots/stock.png)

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
npm test                         # unit tests: market hours, mint parsing, fair value, pricing, buy guard, positions, shadow health, history, US open scoring, map colours
npm run snapshot -- --quotes     # print one snapshot in the terminal
npm run snapshot -- --asset tesla --quotes
npm run backfill-history         # rebuild per-stock chart history from the daily recordings
```

The board reads the recorder's latest snapshot when it is fresh (it carries executable quotes for every token). Without a running recorder it computes fair values live and shows indicative last-trade premiums. Stock pages use the same snapshot when it priced every token of the stock, so they load at once and match the board; otherwise they quote live, which waits on Jupiter's rate limit.

## Deploy (single VM)

The app and the recorder share files on disk (`data/recordings/`), so the simplest production setup is one small VM running both, with Caddy for HTTPS:

```bash
# once, on a fresh Ubuntu 24.04 VM (2 GB RAM is enough): swap, Node 26, Caddy
bash deploy/setup-vm.sh <your-hostname>        # e.g. 203-0-113-10.sslip.io
# from your machine, every release: copy the working tree + .env.local, build, restart
GCP_PROJECT=<project-id> deploy/deploy.sh
```

`deploy/fairmark-web.service` runs `next start` behind Caddy; `deploy/fairmark-recorder.service` records every 4 minutes (about 14k CoinGecko calls a day) and quotes every token through Jupiter each cycle. With a Jupiter API key, requests are spread over the keyless lite API and the key (free plan: 1 request per second for the whole account), spaced to leave room for buy quotes; if one is rate limited or down, requests move to the other.

## Project layout

```
src/lib/coingecko.ts      CoinGecko + onchain client
src/lib/fair-value.ts     fair value from perps, brought up to date live
src/lib/live-perps.ts     live venue prices (OKX, Gate, Bitget, MEXC)
src/lib/solana/mint.ts    Token-2022 mint facts
src/lib/jupiter.ts        executable two-sided quotes, spread over keyless and keyed lanes
src/lib/market-hours.ts   NYSE session clock
src/lib/snapshot.ts       puts it all together
src/lib/buy-guard.ts      slippage that caps a buy at fair value + limit
src/lib/positions.ts      wallet holdings at fair value
src/lib/kamino.ts         Kamino Lend obligations and loans
src/lib/shadow-health.ts  loan health re-marked at fair value
src/lib/history.ts        premium history rows, series and stats, quotes aligned to fair value
src/lib/fair-history.ts   fair value vs the last US close, US open scorecard
src/lib/heat.ts           market-map colours (contrast-checked)
src/components/           market map, token gauge, fair value and premium charts, buy panel, wallet
scripts/discover.ts       builds the universe
scripts/recorder.ts       records snapshots and per-stock history
src/app/                  Next.js 16 app (board, stock pages, positions, buy API)
deploy/                   single-VM setup, deploy script, systemd units
```

## Status

Working: data engine, recorder, market-map board, stock pages with token gauge, fair value history, US open scorecard and premium history, buy-at-fair, positions and Kamino shadow health. Next: alerts.

Fair values, premiums and labels are Fairmark calculations, not CoinGecko fields. Nothing here is investment advice.

MIT licensed (see `LICENSE`).
