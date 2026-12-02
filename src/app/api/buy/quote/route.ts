import { parseBuyInput, quoteBuy } from "@/lib/server/buy";

/** Cheapest Solana token for an asset and a quote whose worst fill is fair value + the buyer's limit. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const input = parseBuyInput(body);
  if (typeof input === "string") return Response.json({ ok: false, reason: input }, { status: 400 });
  try {
    return Response.json(await quoteBuy(input));
  } catch (err) {
    return Response.json({ ok: false, reason: `Couldn't get a price: ${(err as Error).message.slice(0, 200)}` }, { status: 502 });
  }
}
