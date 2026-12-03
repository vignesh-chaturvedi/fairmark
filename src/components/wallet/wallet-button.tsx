"use client";

import { useEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/format";
import { useWallet } from "./wallet-context";

/** Header control: connect a Wallet Standard wallet, show the address, disconnect. */
export function WalletButton() {
  const { wallets, account, wallet, connecting, error, connect, disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (account && wallet) {
    return (
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-10 items-center gap-2 rounded-lg border border-line bg-panel px-3 text-sm hover:bg-panel-2"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={wallet.icon} alt="" width={16} height={16} className="size-4" />
          <span className="num">{shortAddress(account.address)}</span>
        </button>
        {open ? (
          <div className="absolute right-0 z-10 mt-1 w-44 rounded-md border border-line bg-panel p-1 text-sm shadow-lg">
            <a
              className="block rounded px-2 py-1.5 hover:bg-panel-2"
              href={`https://solscan.io/account/${account.address}`}
              target="_blank"
              rel="noreferrer"
            >
              View on Solscan
            </a>
            <button
              type="button"
              className="block w-full rounded px-2 py-1.5 text-left hover:bg-panel-2"
              onClick={() => {
                setOpen(false);
                void disconnect();
              }}
            >
              Disconnect
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={connecting}
        className="min-h-10 rounded-lg bg-accent px-4 text-sm font-semibold whitespace-nowrap text-bg hover:opacity-90 disabled:opacity-60"
      >
        {connecting ? (
          "Connecting…"
        ) : (
          <>
            Connect<span className="hidden sm:inline"> wallet</span>
          </>
        )}
      </button>
      {open ? (
        <div className="absolute right-0 z-10 mt-1 w-60 rounded-md border border-line bg-panel p-1 text-sm shadow-lg">
          {wallets.length === 0 ? (
            <p className="px-2 py-2 text-muted">
              No Solana wallet found in this browser. Install{" "}
              <a className="underline" href="https://phantom.com" target="_blank" rel="noreferrer">
                Phantom
              </a>
              ,{" "}
              <a className="underline" href="https://solflare.com" target="_blank" rel="noreferrer">
                Solflare
              </a>{" "}
              or{" "}
              <a className="underline" href="https://backpack.app" target="_blank" rel="noreferrer">
                Backpack
              </a>
              .
            </p>
          ) : (
            wallets.map((w) => (
              <button
                key={w.name}
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-panel-2"
                onClick={() => {
                  setOpen(false);
                  void connect(w);
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.icon} alt="" width={18} height={18} className="size-[18px]" />
                {w.name}
              </button>
            ))
          )}
          {error ? <p className="px-2 py-1.5 text-xs text-warn">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
