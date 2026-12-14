import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MINT = "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W";
const ENV_KEYS = ["JUPITER_API_KEY", "JUPITER_SPACING_MS", "JUPITER_KEYED_SPACING_MS"] as const;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const quoteBody = { inputMint: USDC, outputMint: MINT, inAmount: "1000000", outAmount: "2700", otherAmountThreshold: "2686" };

/** A fresh copy of the modules, so the per-host spacing state doesn't leak between tests. */
async function load() {
  vi.resetModules();
  return import("../src/lib/jupiter");
}

describe("Jupiter lanes", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.JUPITER_SPACING_MS = "1";
    process.env.JUPITER_KEYED_SPACING_MS = "1";
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    vi.unstubAllGlobals();
  });

  it("uses only the keyless lite API without a key, and both lanes with one", async () => {
    const { jupiterLanes } = await load();
    expect(jupiterLanes({}).map((l) => l.name)).toEqual(["lite"]);
    expect(jupiterLanes({}).at(0)?.spacingMs).toBe(1_100);

    const lanes = jupiterLanes({ JUPITER_API_KEY: " k3y ", JUPITER_SPACING_MS: "1500", JUPITER_KEYED_SPACING_MS: "1600" });
    expect(lanes.map((l) => [l.name, l.host, l.spacingMs])).toEqual([
      ["keyed", "api.jup.ag", 1_600],
      ["lite", "lite-api.jup.ag", 1_500],
    ]);
    expect(lanes[0].headers).toEqual({ "x-api-key": "k3y" });
  });

  it("sends the first request to the keyed lane, with the key in a header", async () => {
    process.env.JUPITER_API_KEY = "test-key";
    const fetchMock = vi.fn(async () => json(quoteBody));
    vi.stubGlobal("fetch", fetchMock);
    const { getQuote } = await load();

    await expect(getQuote(USDC, MINT, BigInt(1_000_000))).resolves.toMatchObject({ outAmount: "2700" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("https://api.jup.ag/swap/v1/quote?")).toBe(true);
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("test-key");
  });

  it("moves a rate-limited request to the other lane at once, and keeps off that lane for a while", async () => {
    process.env.JUPITER_API_KEY = "test-key";
    const fetchMock = vi.fn(async (url: string) => (url.startsWith("https://api.jup.ag/") ? json({ message: "Rate limit exceeded" }, 429) : json(quoteBody)));
    vi.stubGlobal("fetch", fetchMock);
    const { getQuote } = await load();

    await expect(getQuote(USDC, MINT, BigInt(1_000_000))).resolves.toMatchObject({ outAmount: "2700" });
    expect(fetchMock.mock.calls.map(([u]) => new URL(u).host)).toEqual(["api.jup.ag", "lite-api.jup.ag"]);

    await getQuote(USDC, MINT, BigInt(1_000_000));
    expect(new URL(fetchMock.mock.calls[2][0]).host).toBe("lite-api.jup.ag");
  });

  it("doesn't retry a request Jupiter rejected (400: no route) on the other lane", async () => {
    process.env.JUPITER_API_KEY = "test-key";
    const fetchMock = vi.fn(async () => json({ error: "Could not find any route" }, 400));
    vi.stubGlobal("fetch", fetchMock);
    const { getQuote } = await load();

    await expect(getQuote(USDC, MINT, BigInt(1_000_000))).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("goes keyless when no key is set", async () => {
    delete process.env.JUPITER_API_KEY;
    const fetchMock = vi.fn(async () => json(quoteBody));
    vi.stubGlobal("fetch", fetchMock);
    const { getQuote } = await load();

    await getQuote(USDC, MINT, BigInt(1_000_000));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).host).toBe("lite-api.jup.ag");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBeUndefined();
  });
});
