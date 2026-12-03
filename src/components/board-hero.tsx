import type { CSSProperties } from "react";
import { relativeTime } from "@/lib/format";
import { HEAT_LEGEND } from "@/lib/heat";
import { countdownTo, moodOf, type HeroData } from "@/lib/hero";
import type { BoardSnapshot } from "@/lib/server/data";
import { Countdown } from "./countdown";
import { Num, SessionPill } from "./ui";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/** Headline and one-line explanation: static, so the page paints it before any data. */
export function BoardHeadline() {
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <h1 className="text-4xl leading-[1.05] font-bold tracking-tight text-balance sm:text-[44px]">
        What is every stock token on Solana really worth, right now?
      </h1>
      <p className="text-base text-pretty text-muted">
        Fair value per share from 24/7 perpetual futures and each mint&apos;s dividend multiplier, against what a real $1,000
        trade on Solana pays.
      </p>
    </div>
  );
}

/** The board's hero: live status, the headline with the market's mood, and the numbers behind it. */
export function BoardHero({ snap, data }: { snap: BoardSnapshot; data: HeroData }) {
  const stats = [
    { value: data.priced, label: "stocks with a 24/7 fair value" },
    { value: data.perpQuotes, label: "perp venue quotes behind those fair values" },
    ...(data.tokensQuoted > 0 ? [{ value: data.tokensQuoted, label: "Solana tokens quoted on Jupiter this round" }] : []),
  ];
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <LiveBadge />
        <SessionLine snap={snap} />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
        <BoardHeadline />
        <MoodCard data={data} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:auto-cols-fr sm:grid-flow-col">
        {stats.map((s, i) => (
          <div key={s.label} className="flex flex-col gap-1 rounded-xl border border-line bg-panel px-4 py-3">
            <span className="text-3xl font-semibold tracking-tight">
              <RollNumber value={s.value} start={100 + i * 150} />
            </span>
            <span className="text-sm text-muted">{s.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs font-semibold tracking-wide text-ink">
      <span aria-hidden className="relative flex size-2">
        <span className="absolute inline-flex size-full rounded-full bg-[#12a150] opacity-70 motion-safe:animate-ping" />
        <span className="relative inline-flex size-2 rounded-full bg-[#12a150]" />
      </span>
      LIVE
    </span>
  );
}

/** Session pill, a ticking countdown to the US open, and how fresh the quotes are. */
function SessionLine({ snap }: { snap: BoardSnapshot }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
      <SessionPill session={snap.session} label={snap.sessionLabel} />
      {snap.session === "regular" ? (
        <span>US market open: fair value tracks live index prices.</span>
      ) : (
        <span>
          Regular session opens in{" "}
          <span className="text-ink">
            <Countdown to={snap.nextRegularOpen} initial={countdownTo(snap.nextRegularOpen)} />
          </span>
        </span>
      )}
      <span>
        {snap.source === "recorder" ? (
          <>
            Quotes updated <Num>{relativeTime(snap.t)}</Num>, ${snap.quoteSizeUsd.toLocaleString("en-US")} each way
          </>
        ) : (
          "Indicative pool prices (recorder offline)"
        )}
      </span>
    </div>
  );
}

/** One word for the market, and how many stocks sit in each heat step. */
function MoodCard({ data }: { data: HeroData }) {
  const total = data.counts.cheap + data.counts.fair + data.counts.rich;
  return (
    <div className="flex w-full max-w-sm flex-col gap-3 rounded-xl border border-line bg-panel p-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs text-muted">How Solana prices them right now</span>
        <span className="num text-xs text-muted">{total} quoted</span>
      </div>
      <span className="overflow-hidden text-2xl font-bold tracking-tight">
        <span className="anim-roll-up">{moodOf(data.counts)}</span>
      </span>
      {total > 0 ? (
        <div
          className="flex h-3 gap-0.5 overflow-hidden rounded"
          role="img"
          aria-label={`${data.counts.cheap} cheap, ${data.counts.fair} fair, ${data.counts.rich} rich`}
        >
          {data.buckets.map((n, i) =>
            n > 0 ? <span key={i} className="anim-grow-x h-full" style={{ ...delay(150 + i * 90), flexGrow: n, background: HEAT_LEGEND[i].bg }} /> : null,
          )}
        </div>
      ) : null}
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-cheap">
          <Num>{data.counts.cheap}</Num> cheap
        </span>
        <span className="text-muted">
          <Num>{data.counts.fair}</Num> within ±15 bps
        </span>
        <span className="text-rich">
          <Num>{data.counts.rich}</Num> rich
        </span>
      </div>
    </div>
  );
}

/** A number whose digits roll up into place, one after another. */
function RollNumber({ value, start = 0 }: { value: number; start?: number }) {
  const text = value.toLocaleString("en-US");
  return (
    <span className="num inline-flex overflow-hidden" aria-label={text}>
      {[...text].map((ch, i) => (
        <span key={i} aria-hidden className="anim-roll-up" style={delay(start + i * 55)}>
          {ch}
        </span>
      ))}
    </span>
  );
}
