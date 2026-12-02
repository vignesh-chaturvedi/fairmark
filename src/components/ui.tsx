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

const sessionTone: Record<Session, string> = {
  regular: "bg-cheap-bg text-cheap",
  pre: "bg-fair-bg text-fair",
  post: "bg-fair-bg text-fair",
  overnight: "bg-fair-bg text-fair",
  closed: "bg-rich-bg text-rich",
};

export function SessionPill({ session, label }: { session: Session; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${sessionTone[session]}`}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

export function Panel({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-panel">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside ? <div className="text-xs text-muted">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function AssetLogo({ src, alt }: { src: string | null; alt: string }) {
  if (!src) return <span className="inline-block size-6 rounded-full bg-panel-2" aria-hidden />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} width={24} height={24} className="size-6 rounded-full" loading="lazy" />;
}
