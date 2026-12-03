import { FAIR_BAND_BPS, bps } from "@/lib/format";
import type { TokenSnapshot } from "@/lib/snapshot";
import { Panel } from "./ui";

const signed = (v: number) => bps(v).replace(" bps", "");

/**
 * Where each Solana token trades against fair value: one bar per token from its
 * executable sell (bid) to buy (ask) premium, on a scale with the fair band in the middle.
 */
export function TokenGauge({ tokens, colorOf, quoteSizeUsd }: { tokens: TokenSnapshot[]; colorOf: Record<string, string>; quoteSizeUsd: number }) {
  const quoted = tokens.filter((t) => t.units?.comparable && !t.suspect && t.premiumBps);
  if (!quoted.length) return null;
  const others = tokens.filter((t) => !quoted.includes(t));

  const maxAbs = Math.max(FAIR_BAND_BPS + 5, ...quoted.flatMap((t) => [Math.abs(t.premiumBps!.ask), Math.abs(t.premiumBps!.bid)]));
  const D = Math.min(Math.ceil((maxAbs * 1.15) / 10) * 10, 1000);
  const pct = (v: number) => Math.max(0, Math.min(100, ((v + D) / (2 * D)) * 100));
  const lo = pct(-FAIR_BAND_BPS);
  const hi = pct(FAIR_BAND_BPS);
  const zones = `linear-gradient(90deg, var(--cheap-bg) 0% ${lo}%, var(--fair-bg) ${lo}% ${hi}%, var(--rich-bg) ${hi}% 100%)`;
  const bandLabels = hi - 50 >= 9; // room for "±15" beside "fair"

  return (
    <Panel title="Where each token trades against fair value" aside={<>Sell to buy, ${quoteSizeUsd.toLocaleString("en-US")} each way, bps per share</>}>
      <div className="grid grid-cols-1 items-center gap-x-5 gap-y-2 px-4 py-4 sm:grid-cols-[minmax(110px,170px)_minmax(0,1fr)] sm:gap-y-3">
        {quoted.map((t) => {
          const { ask, bid } = t.premiumBps!;
          const from = pct(Math.min(ask, bid));
          const to = pct(Math.max(ask, bid));
          return (
            <div key={t.mint} className="contents">
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="font-semibold">{t.symbol}</span>
                <span className="truncate text-xs text-muted">{t.issuerName}</span>
              </span>
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                <div
                  className="relative h-9 min-w-[180px] flex-1 rounded-md"
                  style={{ background: zones }}
                  role="img"
                  aria-label={`${t.symbol}: sell ${signed(bid)} bps, buy ${signed(ask)} bps against fair value`}
                >
                  <span aria-hidden className="absolute inset-y-1 border-l border-dashed border-[#b8c0cc]" style={{ left: `${lo}%` }} />
                  <span aria-hidden className="absolute inset-y-1 border-l border-dashed border-[#b8c0cc]" style={{ left: `${hi}%` }} />
                  <span aria-hidden className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-ink" />
                  <span
                    aria-hidden
                    className="absolute top-1/2 h-2.5 min-w-2.5 -translate-y-1/2 rounded-full ring-2 ring-white"
                    style={{ left: `${from}%`, width: `${to - from}%`, background: colorOf[t.mint] ?? "var(--series-1)" }}
                  />
                </div>
                <span aria-hidden className="num w-44 shrink-0 text-xs text-ink">
                  sell {signed(bid)} · buy {signed(ask)}
                </span>
              </div>
            </div>
          );
        })}
        <span />
        <div aria-hidden className="num relative -mt-1 mr-0 h-4 text-[11px] text-muted sm:mr-48">
          <span className="absolute left-0">−{D}</span>
          {bandLabels ? (
            <span className="absolute -translate-x-1/2" style={{ left: `${lo}%` }}>
              −{FAIR_BAND_BPS} cheap
            </span>
          ) : (
            <span className="absolute -translate-x-1/2" style={{ left: "25%" }}>
              cheap
            </span>
          )}
          <span className="absolute left-1/2 -translate-x-1/2 text-ink">fair</span>
          {bandLabels ? (
            <span className="absolute -translate-x-1/2" style={{ left: `${hi}%` }}>
              +{FAIR_BAND_BPS} rich
            </span>
          ) : (
            <span className="absolute -translate-x-1/2" style={{ left: "75%" }}>
              rich
            </span>
          )}
          <span className="absolute right-0">+{D}</span>
        </div>
      </div>
      {others.length ? (
        <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
          Not on the scale:{" "}
          {others
            .map((t) => `${t.symbol} (${t.units?.comparable === false ? "not comparable" : t.suspect ? "check units" : "no quote"})`)
            .join(", ")}
        </p>
      ) : null}
    </Panel>
  );
}
