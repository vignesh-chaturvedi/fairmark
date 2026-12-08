"use client";

import { useState } from "react";
import { duration, price, tokenAmount, usdValue } from "@/lib/format";
import type { BuildResult, BuyQuoteResult } from "@/lib/server/buy";
import { Attribution } from "./attribution";
import { Num, Panel, PremiumBadge } from "./ui";
import { useWallet } from "./wallet/wallet-context";

const LIMIT_PRESETS = [10, 25, 50] as const;
const QUOTE_TTL_MS = 30_000;
const MIN_SOL_FOR_FEES = 0.003;

type Phase = "idle" | "quoting" | "quoted" | "building" | "signing" | "confirming" | "confirmed" | "failed";

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json()) as T;
}

export function BuyAtFair({ rwaId, symbol, available }: { rwaId: string; symbol: string; available: boolean }) {
  const { account, wallets, connect, signAndSend } = useWallet();
  const [usd, setUsd] = useState("100");
  const [limit, setLimit] = useState<number>(25);
  const [quote, setQuote] = useState<BuyQuoteResult | null>(null);
  const [quotedAt, setQuotedAt] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);

  const amount = Number(usd);
  const busy = phase === "quoting" || phase === "building" || phase === "signing" || phase === "confirming";

  async function fetchQuote(): Promise<BuyQuoteResult | null> {
    setPhase("quoting");
    setMessage(null);
    setSignature(null);
    try {
      const q = await postJson<BuyQuoteResult>("/api/buy/quote", {
        rwaId,
        usd: amount,
        maxPremiumBps: limit,
        owner: account?.address,
      });
      setQuote(q);
      setQuotedAt(Date.now());
      setPhase("quoted");
      return q;
    } catch {
      setPhase("failed");
      setMessage("Couldn't reach the pricing service. Try again.");
      return null;
    }
  }

  async function buy() {
    if (!account) return;
    let q = quote;
    if (!q?.ok || Date.now() - quotedAt > QUOTE_TTL_MS) q = await fetchQuote();
    if (!q?.ok || !q.quoteResponse) return;

    setPhase("building");
    const built = await postJson<BuildResult>("/api/buy/build", {
      rwaId,
      maxPremiumBps: limit,
      owner: account.address,
      quoteResponse: q.quoteResponse,
    }).catch(() => ({ ok: false as const, reason: "Couldn't reach the server." }));
    if (!built.ok) {
      setPhase("failed");
      setMessage(built.reason);
      return;
    }

    setPhase("signing");
    let sig: string;
    try {
      sig = await signAndSend(built.transaction);
    } catch (err) {
      setPhase("quoted");
      setMessage(`Not sent: ${(err as Error).message || "the wallet rejected the request."}`);
      return;
    }
    setSignature(sig);
    setPhase("confirming");
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 2_000));
      const s = await postJson<{ status: string; error: string | null }>("/api/tx", { signature: sig }).catch(() => null);
      if (s?.status === "confirmed" || s?.status === "finalized") {
        setPhase("confirmed");
        return;
      }
      if (s?.status === "failed") {
        setPhase("failed");
        setMessage(
          /6001|0x1771|slippage/i.test(s.error ?? "")
            ? "The price moved past your limit before the transaction landed, so it failed instead of filling. Nothing was bought; only the network fee was spent."
            : `The transaction failed onchain: ${s.error}`,
        );
        return;
      }
    }
    setPhase("failed");
    setMessage("Not confirmed after 60s. Check Solscan for the final status.");
  }

  if (!available) {
    return (
      <Panel title="Buy at fair">
        <p className="px-4 py-3 text-sm text-muted">
          Not available for {symbol}: there is no fair value it can be compared with (no live perpetuals, or a pre-IPO token).
        </p>
      </Panel>
    );
  }

  const best = quote?.best ?? null;
  const fair = quote?.fair ?? null;
  const w = quote?.wallet ?? null;
  const notEnoughUsdc = !!(w && w.usdc < amount);
  const notEnoughSol = !!(w && w.sol < MIN_SOL_FOR_FEES);

  return (
    <Panel title="Buy at fair" aside={<>Never pays more than fair value + your limit</>}>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted">
            Amount (USDC)
            <span className="flex min-h-11 items-center rounded-lg border border-line bg-bg px-3 focus-within:border-ink">
              <span className="text-muted">$</span>
              <input
                inputMode="decimal"
                value={usd}
                onChange={(e) => setUsd(e.target.value.replace(/[^0-9.]/g, ""))}
                className="num w-24 bg-transparent px-1 py-1.5 text-base text-ink outline-none"
                aria-label="Amount in USDC"
              />
            </span>
          </label>
          <div className="flex flex-col gap-1 text-xs text-muted">
            Max premium over fair value
            <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-line" role="group" aria-label="Max premium">
              {LIMIT_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setLimit(p)}
                  className={`num min-h-11 px-3 text-sm ${limit === p ? "bg-accent text-bg" : "bg-bg text-ink hover:bg-panel-2"}`}
                  aria-pressed={limit === p}
                >
                  {p} bps
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchQuote()}
            disabled={busy || !(amount >= 1)}
            className="min-h-11 rounded-lg border border-line bg-panel px-4 text-sm font-medium hover:bg-panel-2 disabled:opacity-50"
          >
            {phase === "quoting" ? "Finding the best price…" : quote ? "Refresh price" : "Get price"}
          </button>
        </div>

        {quote && fair ? (
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-muted">
              Fair value <Num className="text-ink">{price(fair.value)}</Num> per share from {fair.venuesUsed} perp venues ·{" "}
              {fair.sessionLabel} ·{" "}
              {fair.liveVenues > 0
                ? "brought up to date with live venue prices"
                : fair.dataAgeSec != null
                  ? `CoinGecko data ${duration(fair.dataAgeSec * 1000)} old`
                  : "CoinGecko data"}
            </p>
            <ul className="flex flex-col divide-y divide-line border-y border-line" aria-label="You pay per share, by Solana token">
              {quote.candidates.map((c) => (
                <li key={c.mint} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2">
                  <span className={c.mint === best?.mint ? "font-semibold" : "text-muted"}>
                    {c.symbol} <span className="text-xs font-normal text-muted">{c.issuerName}</span>
                    {c.mint === best?.mint ? (
                      <span className="ml-1.5 rounded bg-ink px-1.5 py-0.5 text-[11px] font-semibold text-bg">best</span>
                    ) : null}
                  </span>
                  <span className="flex items-center gap-2">
                    <Num className={c.mint === best?.mint ? "text-ink" : "text-muted"}>{price(c.askPerShare)}</Num>
                    <PremiumBadge value={c.premiumBps} />
                  </span>
                  <span className="w-full text-xs text-muted">{c.route.join(" → ")}</span>
                </li>
              ))}
            </ul>

            {quote.ok && best && quote.guard ? (
              <div className="rounded-lg border border-line bg-bg p-3">
                <p>
                  You get about <Num>{tokenAmount(best.tokensOut, best.askPerShare)}</Num> {best.symbol}, and at least{" "}
                  <Num>{tokenAmount(best.minTokensOut, best.askPerShare)}</Num>.
                </p>
                <p className="mt-1 text-muted">
                  Worst possible fill <Num className="text-ink">{price(quote.guard.worstPerShare)}</Num> per share, inside your limit of{" "}
                  <Num className="text-ink">{price(quote.guard.limitPerShare)}</Num> (fair + {limit} bps). The swap enforces this
                  onchain: if the price moves past it, the transaction fails instead of filling.
                </p>
              </div>
            ) : quote.reason ? (
              <p className="text-warn">{quote.reason}</p>
            ) : null}

            {quote.skipped.length ? <p className="text-xs text-muted">Skipped: {quote.skipped.join(" · ")}</p> : null}
            {w ? (
              <p className="text-xs text-muted">
                Wallet: <Num>{usdValue(w.usdc, false)}</Num> USDC · <Num>{tokenAmount(w.sol, 150)}</Num> SOL
                {notEnoughUsdc ? <span className="text-warn"> · not enough USDC for ${amount}</span> : null}
                {notEnoughSol ? <span className="text-warn"> · add a little SOL for network fees</span> : null}
              </p>
            ) : null}
          </div>
        ) : quote?.reason ? (
          <p className="text-sm text-warn">{quote.reason}</p>
        ) : null}

        <div className="flex flex-col gap-2" aria-live="polite">
          {!account ? (
            <button
              type="button"
              onClick={() => wallets[0] && void connect(wallets[0])}
              disabled={wallets.length === 0}
              className="min-h-12 w-full rounded-lg bg-accent px-4 text-sm font-semibold text-bg hover:opacity-90 disabled:opacity-50"
              title={wallets.length === 0 ? "Install Phantom, Solflare or Backpack" : undefined}
            >
              {wallets.length === 0 ? "No Solana wallet found" : `Connect ${wallets[0].name} to buy`}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void buy()}
              disabled={busy || !quote?.ok || notEnoughUsdc || notEnoughSol}
              className="min-h-12 w-full rounded-lg bg-accent px-4 text-sm font-semibold text-bg hover:opacity-90 disabled:opacity-50"
            >
              {phase === "building"
                ? "Checking against fair value…"
                : phase === "signing"
                  ? "Approve in your wallet…"
                  : phase === "confirming"
                    ? "Confirming…"
                    : `Buy $${amount || 0} of ${symbol}${best ? ` (${best.symbol})` : ""} at fair`}
            </button>
          )}
          {phase === "confirmed" && signature ? (
            <span className="text-sm text-cheap">
              Bought.{" "}
              <a className="underline" href={`https://solscan.io/tx/${signature}`} target="_blank" rel="noreferrer">
                View on Solscan
              </a>
            </span>
          ) : null}
          {phase === "confirming" && signature ? (
            <a className="text-sm text-muted underline" href={`https://solscan.io/tx/${signature}`} target="_blank" rel="noreferrer">
              Sent, waiting for confirmation
            </a>
          ) : null}
          {message ? <span className="text-sm text-warn">{message}</span> : null}
        </div>
      </div>
      <Attribution also="quotes and swaps by Jupiter" />
    </Panel>
  );
}
