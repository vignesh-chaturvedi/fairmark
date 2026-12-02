/** Small Solana JSON-RPC helpers used by the buy flow. */
import { solanaRpcUrl } from "../config";
import { fetchJson } from "../http";

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetchJson<{ result?: T; error?: { message: string } }>(solanaRpcUrl(), {
    method: "POST",
    body: { jsonrpc: "2.0", id: 1, method, params },
    spacingMs: 100,
    retries: 2,
  });
  if (res.error || res.result === undefined) throw new Error(`${method} failed: ${res.error?.message ?? "no result"}`);
  return res.result;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
export const isAddress = (s: unknown): s is string => typeof s === "string" && s.length >= 32 && s.length <= 44 && BASE58.test(s);
export const isSignature = (s: unknown): s is string => typeof s === "string" && s.length >= 64 && s.length <= 90 && BASE58.test(s);

/** Total balance of one SPL / Token-2022 mint held by `owner`, in UI units. */
export async function getTokenBalance(owner: string, mint: string): Promise<number> {
  const res = await rpc<{
    value: Array<{ account: { data: { parsed: { info: { tokenAmount: { uiAmountString: string } } } } } }>;
  }>("getTokenAccountsByOwner", [owner, { mint }, { encoding: "jsonParsed" }]);
  return res.value.reduce((sum, a) => sum + Number(a.account.data.parsed.info.tokenAmount.uiAmountString), 0);
}

export async function getSolBalance(owner: string): Promise<number> {
  const res = await rpc<{ value: number }>("getBalance", [owner]);
  return res.value / 1e9;
}

export interface SignatureState {
  status: "pending" | "processed" | "confirmed" | "finalized" | "failed";
  error: string | null;
}

export async function getSignatureState(signature: string): Promise<SignatureState> {
  const res = await rpc<{ value: Array<{ confirmationStatus: string | null; err: unknown } | null> }>("getSignatureStatuses", [
    [signature],
    { searchTransactionHistory: true },
  ]);
  const s = res.value[0];
  if (!s) return { status: "pending", error: null };
  if (s.err) return { status: "failed", error: JSON.stringify(s.err) };
  const c = s.confirmationStatus;
  return { status: c === "finalized" ? "finalized" : c === "confirmed" ? "confirmed" : "processed", error: null };
}
