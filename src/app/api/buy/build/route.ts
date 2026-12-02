import { buildBuy, parseBuildInput } from "@/lib/server/buy";

/** Re-checks a quote against fair value now and returns the unsigned swap transaction for the wallet to sign. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const input = parseBuildInput(body);
  if (typeof input === "string") return Response.json({ ok: false, reason: input }, { status: 400 });
  try {
    return Response.json(await buildBuy(input));
  } catch (err) {
    return Response.json({ ok: false, reason: `Couldn't build the transaction: ${(err as Error).message.slice(0, 200)}` }, { status: 502 });
  }
}
