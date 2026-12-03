import type { ReactNode } from "react";
import { bps, premiumVerdict } from "@/lib/format";
import type { Session } from "@/lib/market-hours";

export function Num({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`num ${className}`}>{children}</span>;
}

const toneClass = {
  fair: "bg-fair-bg text-fair",
  rich: "bg-rich-bg text-rich",
  cheap: "bg-cheap-bg text-cheap",
  none: "bg-panel-2 text-muted",
} as const;

/** Premium of a Solana price over fair value. Words + sign, never color alone. */
export function PremiumBadge({
  value,
  indicative = false,
  suspect = false,
  notComparable = false,
}: {
  value: number | null | undefined;
  indicative?: boolean;
  suspect?: boolean;
  notComparable?: boolean;
}) {
  if (notComparable || suspect) {
    return (
      <span
        className="inline-flex items-center rounded bg-panel-2 px-1.5 py-0.5 text-xs text-muted"
        title={suspect ? "More than 10% from fair value: almost certainly a unit mismatch, so it is left out of rankings" : "No verified reference unit for this token"}
      >
        {suspect ? "Check units" : "Not comparable"}
      </span>
    );
  }
  const v = premiumVerdict(value);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs ${toneClass[v.tone]}`}
      title={indicative ? "Indicative: last trade on the deepest pool, not an executable quote" : "Executable mid-price vs fair value"}
    >
      <span className="font-medium">{v.label}</span>
      <Num>
        {indicative && value != null ? "~" : ""}
        {bps(value)}
      </Num>
    </span>
  );
}

/** Green dot while the US regular session is open, grey otherwise. */
const sessionDot: Record<Session, string> = {
  regular: "bg-[#12a150]",
  pre: "bg-[#8a94a6]",
  post: "bg-[#8a94a6]",
  overnight: "bg-[#8a94a6]",
  closed: "bg-[#8a94a6]",
};

export function SessionPill({ session, label }: { session: Session; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 text-xs font-medium text-ink">
      <span aria-hidden className={`size-2 rounded-full ${sessionDot[session]}`} />
      {label}
    </span>
  );
}

export function Panel({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside ? <div className="text-xs text-muted">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function AssetLogo({ src, alt, size = 24 }: { src: string | null; alt: string; size?: number }) {
  if (!src) return <span className="inline-block shrink-0 rounded-full bg-panel-2" style={{ width: size, height: size }} aria-hidden />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} width={size} height={size} className="shrink-0 rounded-full" style={{ width: size, height: size }} loading="lazy" />
  );
}
