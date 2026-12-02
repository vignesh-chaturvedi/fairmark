/**
 * Reads Token-2022 mint accounts straight from Solana and extracts the facts
 * that change what a stock token is worth or what its holder can do:
 *
 *  - scaledUiAmountConfig: the issuer's share multiplier. xStocks, Ondo and
 *    Backpack fold reinvested dividends / splits into it. Swaps and pool
 *    reserves use raw amounts, so a pool price is per *raw* token and
 *    per-share price = raw price / effective multiplier.
 *  - pausableConfig: the issuer can halt all transfers.
 *  - permanentDelegate: the issuer can move or burn any holder's tokens.
 *  - defaultAccountState / transferHook: compliance plumbing.
 */
import { chunk, fetchJson } from "../http";
import { solanaRpcUrl } from "../config";

export interface MultiplierChange {
  from: number;
  to: number;
  /** unix seconds */
  effectiveAt: number;
  /** (to / from - 1) */
  change: number;
}

export interface MintFacts {
  mint: string;
  program: "token-2022" | "spl-token" | "unknown";
  decimals: number | null;
  /** Multiplier in force at `asOf`. 1 when the mint has no scaled UI amount extension. */
  multiplier: number;
  hasScaledUiAmount: boolean;
  /** A scheduled multiplier change that has not taken effect yet. */
  pendingMultiplier: MultiplierChange | null;
  /** The most recent multiplier change that already took effect (if the mint still records it). */
  lastMultiplierChange: MultiplierChange | null;
  paused: boolean | null;
  permanentDelegate: string | null;
  defaultAccountState: string | null;
  transferHookProgram: string | null;
  name: string | null;
  symbol: string | null;
  /** unix seconds the facts are evaluated at */
  asOf: number;
}

const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

interface ParsedExtension {
  extension: string;
  state?: Record<string, unknown>;
}

interface ParsedMintAccount {
  owner: string;
  data: { parsed?: { type?: string; info?: { decimals?: number; extensions?: ParsedExtension[] } } } | unknown[];
}

/** Pure parser, separated for testing. */
export function parseMintFacts(mint: string, account: ParsedMintAccount | null, asOfSec: number): MintFacts {
  const base: MintFacts = {
    mint,
    program: "unknown",
    decimals: null,
    multiplier: 1,
    hasScaledUiAmount: false,
    pendingMultiplier: null,
    lastMultiplierChange: null,
    paused: null,
    permanentDelegate: null,
    defaultAccountState: null,
    transferHookProgram: null,
    name: null,
    symbol: null,
    asOf: asOfSec,
  };
  if (!account) return base;

  base.program = account.owner === TOKEN_2022 ? "token-2022" : account.owner === SPL_TOKEN ? "spl-token" : "unknown";
  const info = Array.isArray(account.data) ? undefined : account.data.parsed?.info;
  if (!info) return base;
  base.decimals = typeof info.decimals === "number" ? info.decimals : null;

  for (const ext of info.extensions ?? []) {
    const s = ext.state ?? {};
    switch (ext.extension) {
      case "scaledUiAmountConfig": {
        base.hasScaledUiAmount = true;
        const current = Number(s.multiplier);
        const next = Number(s.newMultiplier);
        const at = Number(s.newMultiplierEffectiveTimestamp);
        const hasSchedule = Number.isFinite(next) && Number.isFinite(at) && at > 0;
        if (hasSchedule && asOfSec >= at) {
          base.multiplier = next;
          if (Number.isFinite(current) && current !== next) {
            base.lastMultiplierChange = { from: current, to: next, effectiveAt: at, change: next / current - 1 };
          }
        } else {
          base.multiplier = Number.isFinite(current) && current > 0 ? current : 1;
          if (hasSchedule && next !== base.multiplier) {
            base.pendingMultiplier = {
              from: base.multiplier,
              to: next,
              effectiveAt: at,
              change: next / base.multiplier - 1,
            };
          }
        }
        break;
      }
      case "pausableConfig":
        base.paused = s.paused === true;
        break;
      case "permanentDelegate":
        base.permanentDelegate = typeof s.delegate === "string" ? s.delegate : null;
        break;
      case "defaultAccountState":
        base.defaultAccountState = typeof s.accountState === "string" ? s.accountState : null;
        break;
      case "transferHook":
        base.transferHookProgram = typeof s.programId === "string" ? s.programId : null;
        break;
      case "tokenMetadata":
        base.name = typeof s.name === "string" ? s.name : null;
        base.symbol = typeof s.symbol === "string" ? s.symbol : null;
        break;
    }
  }
  return base;
}

/** Fetch and parse many mints (100 per RPC call). */
export async function getMintFacts(mints: string[], asOf: Date = new Date()): Promise<Map<string, MintFacts>> {
  const out = new Map<string, MintFacts>();
  const asOfSec = Math.floor(asOf.getTime() / 1000);
  for (const batch of chunk([...new Set(mints)], 100)) {
    const res = await fetchJson<{
      result?: { value: Array<ParsedMintAccount | null> };
      error?: { message: string };
    }>(solanaRpcUrl(), {
      method: "POST",
      body: { jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [batch, { encoding: "jsonParsed" }] },
      spacingMs: 250,
    });
    if (!res.result) throw new Error(`getMultipleAccounts failed: ${res.error?.message ?? "no result"}`);
    batch.forEach((mint, i) => out.set(mint, parseMintFacts(mint, res.result!.value[i] ?? null, asOfSec)));
  }
  return out;
}
