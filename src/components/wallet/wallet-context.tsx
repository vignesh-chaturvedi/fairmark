"use client";

/**
 * Minimal Solana wallet connection over the Wallet Standard (Phantom,
 * Solflare, Backpack...). Transactions go to the wallet as raw bytes, so any
 * transaction version the wallet supports works.
 */
import { SolanaSignAndSendTransaction, type SolanaSignAndSendTransactionFeature } from "@solana/wallet-standard-features";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
} from "@wallet-standard/features";
import bs58 from "bs58";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export const SOLANA_MAINNET = "solana:mainnet";
const STORAGE_KEY = "fairmark.wallet";

export type SolanaWallet = Wallet & {
  features: StandardConnectFeature &
    SolanaSignAndSendTransactionFeature &
    Partial<StandardDisconnectFeature & StandardEventsFeature>;
};

function isSolanaWallet(w: Wallet): w is SolanaWallet {
  return w.chains.includes(SOLANA_MAINNET) && StandardConnect in w.features && SolanaSignAndSendTransaction in w.features;
}

const pickAccount = (accounts: readonly WalletAccount[]) =>
  accounts.find((a) => a.chains.includes(SOLANA_MAINNET)) ?? accounts[0] ?? null;

interface WalletContextValue {
  wallets: SolanaWallet[];
  wallet: SolanaWallet | null;
  account: WalletAccount | null;
  connecting: boolean;
  error: string | null;
  connect: (wallet: SolanaWallet) => Promise<void>;
  disconnect: () => Promise<void>;
  /** Sign and send a base64 transaction; resolves to the base58 signature. */
  signAndSend: (transactionBase64: string) => Promise<string>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

function remember(name: string | null) {
  try {
    if (name) localStorage.setItem(STORAGE_KEY, name);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable (private mode): nothing to remember
  }
}

function remembered(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<SolanaWallet[]>([]);
  const [wallet, setWallet] = useState<SolanaWallet | null>(null);
  const [account, setAccount] = useState<WalletAccount | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triedSilent = useRef(false);

  const connect = useCallback(async (w: SolanaWallet, silent = false) => {
    setConnecting(true);
    setError(null);
    try {
      const { accounts } = await w.features[StandardConnect].connect(silent ? { silent: true } : undefined);
      const acc = pickAccount(accounts.length ? accounts : w.accounts);
      if (!acc) throw new Error("The wallet returned no Solana account.");
      setWallet(w);
      setAccount(acc);
      remember(w.name);
    } catch (err) {
      if (!silent) setError((err as Error).message || "Connection was rejected.");
    } finally {
      setConnecting(false);
    }
  }, []);

  // Discover wallets as they register, and reconnect silently to the one used last time.
  useEffect(() => {
    const api = getWallets();
    const refresh = () => {
      const list = api.get().filter(isSolanaWallet);
      setWallets(list);
      if (triedSilent.current) return;
      const name = remembered();
      const w = name ? list.find((x) => x.name === name) : undefined;
      if (w) {
        triedSilent.current = true;
        void connect(w, true);
      }
    };
    const initial = setTimeout(refresh, 0);
    const offRegister = api.on("register", refresh);
    const offUnregister = api.on("unregister", refresh);
    return () => {
      clearTimeout(initial);
      offRegister();
      offUnregister();
    };
  }, [connect]);

  // Follow account switches inside the wallet.
  useEffect(() => {
    const on = wallet?.features[StandardEvents]?.on;
    if (!on) return;
    return on("change", ({ accounts }) => {
      if (!accounts) return;
      const acc = pickAccount(accounts);
      setAccount(acc);
      if (!acc) {
        setWallet(null);
        remember(null);
      }
    });
  }, [wallet]);

  const disconnect = useCallback(async () => {
    try {
      await wallet?.features[StandardDisconnect]?.disconnect();
    } finally {
      setWallet(null);
      setAccount(null);
      remember(null);
    }
  }, [wallet]);

  const signAndSend = useCallback(
    async (transactionBase64: string) => {
      if (!wallet || !account) throw new Error("Connect a wallet first.");
      const transaction = Uint8Array.from(atob(transactionBase64), (c) => c.charCodeAt(0));
      const [out] = await wallet.features[SolanaSignAndSendTransaction].signAndSendTransaction({
        account,
        chain: SOLANA_MAINNET,
        transaction,
        options: { commitment: "confirmed" },
      });
      return bs58.encode(out.signature);
    },
    [wallet, account],
  );

  const value = useMemo<WalletContextValue>(
    () => ({ wallets, wallet, account, connecting, error, connect: (w) => connect(w), disconnect, signAndSend }),
    [wallets, wallet, account, connecting, error, connect, disconnect, signAndSend],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}
