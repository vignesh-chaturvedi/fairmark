"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useWallet } from "./wallet/wallet-context";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Pick a wallet to value: the connected one, or any Solana address. */
export function PositionsLookup({ initial = "" }: { initial?: string }) {
  const router = useRouter();
  const { account } = useWallet();
  const [address, setAddress] = useState(initial);
  const valid = BASE58.test(address.trim());

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) router.push(`/positions/${address.trim()}`);
      }}
    >
      <input
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        placeholder="Solana wallet address"
        aria-label="Solana wallet address"
        className="num min-h-11 w-full max-w-md rounded-lg border border-line bg-panel px-3 text-sm outline-none focus:border-ink"
      />
      <button type="submit" disabled={!valid} className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-bg disabled:opacity-50">
        Value positions
      </button>
      {account ? (
        <button
          type="button"
          onClick={() => router.push(`/positions/${account.address}`)}
          className="min-h-11 rounded-lg border border-line bg-panel px-4 text-sm hover:bg-panel-2"
        >
          Use my connected wallet
        </button>
      ) : null}
    </form>
  );
}
