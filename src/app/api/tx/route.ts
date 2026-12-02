import { getSignatureState, isSignature } from "@/lib/solana/rpc";

/** Confirmation status of a transaction signature. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { signature?: unknown } | null;
  if (!isSignature(body?.signature)) return Response.json({ status: "failed", error: "Invalid signature." }, { status: 400 });
  try {
    return Response.json(await getSignatureState(body.signature));
  } catch (err) {
    return Response.json({ status: "pending", error: (err as Error).message.slice(0, 200) });
  }
}
