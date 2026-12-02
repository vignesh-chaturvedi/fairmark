import { connection } from "next/server";
import { bps, pctDelta, price, relativeTime, shortAddress, tokenAmount, usdValue } from "@/lib/format";
import type { Verdict } from "@/lib/shadow-health";
import { getLoans, type LoanView } from "@/lib/server/loans";
import { Attribution } from "./attribution";
import { Num, Panel } from "./ui";

const verdictStyle: Record<Verdict, { label: string; className: string }> = {
  safe: { label: "Safe", className: "bg-cheap-bg text-cheap" },
  watch: { label: "Watch", className: "bg-fair-bg text-fair" },
  "at-risk": { label: "At risk at the open", className: "bg-rich-bg text-rich" },
  liquidatable: { label: "Liquidatable at the open", className: "bg-rich-bg text-warn font-semibold" },
};

const health = (h: number | null) => (h == null ? "--" : h.toFixed(2));
const pct = (x: number | null) => (x == null ? "--" : `${(x * 100).toFixed(1)}%`);

/** Kamino loans backed by tokenized stocks, with health at the lender's prices and at 24/7 fair value. */
export async function LoansSection({ wallet }: { wallet: string }) {
  await connection();
  const r = await getLoans(wallet);
  if (r.loans.length === 0) {
    return (
      <p className="text-xs text-muted">
        No Kamino loans against tokenized stocks for this wallet.
        {r.warnings.length ? <span className="text-warn"> ({r.warnings.join(" · ")})</span> : null}
      </p>
    );
  }
  const closed = r.session !== "regular";
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Loans on Kamino</h2>
        <p className="max-w-3xl text-sm text-muted">
          {closed ? (
            <>
              US markets are shut, so the lender&apos;s stock prices hold the last close. <b className="text-ink">Shadow health</b>{" "}
              re-marks your stock collateral at today&apos;s 24/7 fair value: roughly where the loan lands when the market opens{" "}
              <Num>{relativeTime(r.nextRegularOpen)}</Num>.
            </>
          ) : (
            <>US market is open, so the lender&apos;s prices are live and shadow health should match the lender&apos;s view.</>
          )}
        </p>
      </div>
      {r.loans.map((l) => (
        <LoanCard key={l.obligation} l={l} />
      ))}
      <div className="-mx-4 -mt-2">
        <Attribution also="loan data from Kamino" />
      </div>
      {r.warnings.length ? <p className="text-xs text-warn">Partial data: {r.warnings.join(" · ")}</p> : null}
    </section>
  );
}

function LoanCard({ l }: { l: LoanView }) {
  const s = l.shadow;
  const v = verdictStyle[s.verdict];
  if (s.debtValue <= 0) {
    return (
      <Panel title={`Kamino · ${l.market.name}`} aside={<>Deposits only, no debt</>}>
        <p className="px-4 py-3 text-sm text-muted">
          {s.collateral.map((c) => `${c.mark ? c.mark.assetSymbol : c.symbol} (${c.symbol})`).join(", ")} worth{" "}
          <Num className="text-ink">{usdValue(s.depositsFair, false)}</Num> at fair value. Nothing is borrowed, so it can&apos;t be
          liquidated.
        </p>
      </Panel>
    );
  }
  return (
    <Panel
      title={`Kamino · ${l.market.name}`}
      aside={
        <a className="num underline" href={`https://solscan.io/account/${l.obligation}`} target="_blank" rel="noreferrer">
          {shortAddress(l.obligation)}
        </a>
      }
    >
      <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-4">
        <div>
          <div className="text-xs text-muted">Health at lender&apos;s prices</div>
          <Num className="text-xl font-semibold">{health(s.healthOracle)}</Num>
          <div className="text-xs text-muted">
            LTV <Num>{pct(s.ltvOracle)}</Num> · liquidation at <Num>{pct(l.kamino.liquidationLtv)}</Num>
          </div>
        </div>
        <div>
          <div className="text-xs text-muted">Shadow health at fair value</div>
          <div className="flex items-center gap-2">
            <Num className="text-xl font-semibold">{health(s.healthFair)}</Num>
            <span className={`rounded px-1.5 py-0.5 text-xs ${v.className}`}>{v.label}</span>
          </div>
          <div className="text-xs text-muted">
            LTV <Num>{pct(s.ltvFair)}</Num> at fair
          </div>
        </div>
        <div>
          <div className="text-xs text-muted">Debt</div>
          <Num className="text-xl font-semibold">{usdValue(s.debtValue, false)}</Num>
          <div className="text-xs text-muted">{l.debt.map((d) => d.symbol).join(", ")}</div>
        </div>
        <div>
          <div className="text-xs text-muted">Stocks can fall</div>
          {s.coveredWithoutStocks ? (
            <div className="text-sm">Any amount: other collateral covers the debt</div>
          ) : (
            <>
              <Num className="text-xl font-semibold">{pct(s.stockDropToLiquidation)}</Num>
              <div className="text-xs text-muted">together from fair value before liquidation</div>
            </>
          )}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Collateral</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              <th className="px-3 py-2 text-right font-medium">Lender price</th>
              <th className="px-3 py-2 text-right font-medium">Fair value</th>
              <th className="px-3 py-2 text-right font-medium">Gap</th>
              <th className="px-3 py-2 text-right font-medium">Value at fair</th>
              <th className="px-4 py-2 text-right font-medium">Liquidated at</th>
            </tr>
          </thead>
          <tbody>
            {s.collateral.map((c) => {
              const div = c.mark?.divisor ?? 1;
              return (
                <tr key={c.mint} className="border-b border-line last:border-0">
                  <td className="px-4 py-2">
                    {c.mark ? c.mark.assetSymbol : c.symbol} <span className="text-xs text-muted">{c.symbol}</span>
                    <div className="text-xs text-muted">liquidation LTV {pct(c.liquidationLtv)}</div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Num>{tokenAmount(c.amount * div, c.oraclePerRaw / div)}</Num>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Num>{price(c.oraclePerRaw / div)}</Num>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Num>{c.mark ? price(c.mark.fairPerShare) : "live oracle"}</Num>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Num className={c.gapBps != null && c.gapBps < -100 ? "text-warn" : "text-muted"}>{bps(c.gapBps)}</Num>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Num>{usdValue(c.fairValue, false)}</Num>
                  </td>
                  <td className="px-4 py-2 text-right">
                    {c.liquidationPerShare != null ? (
                      <>
                        <Num>{price(c.liquidationPerShare)}</Num>
                        <div className="text-xs text-muted">
                          <Num>{pctDelta(-(c.liquidationDistance ?? 0), 1)}</Num> from fair
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-muted">{c.mark ? "not on its own" : "--"}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
