import { PositionsLookup } from "@/components/positions-lookup";

export default function PositionsHome() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Positions</h1>
      <p className="max-w-3xl text-sm text-muted">
        See every tokenized stock in a Solana wallet valued at its 24/7 fair value, next to what you&apos;d actually get selling it
        on Solana right now. Holdings and PnL come from CoinGecko&apos;s wallet data; share counts use each token&apos;s onchain
        dividend multiplier, the way your wallet shows them.
      </p>
      <PositionsLookup />
    </div>
  );
}
