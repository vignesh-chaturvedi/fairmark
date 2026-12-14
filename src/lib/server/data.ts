import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";
import { coingeckoConfig } from "../config";
import { assetFromRecording, buildSnapshot, type Snapshot } from "../snapshot";
import { loadUniverse } from "../universe";

export type BoardSource = "recorder" | "live";
export type BoardSnapshot = Snapshot & { source: BoardSource };

const RECORDER_MAX_AGE_MS = 15 * 60 * 1000;

/** The recorder's latest full snapshot, if it is fresh. */
async function readRecording(): Promise<Snapshot | null> {
  try {
    const file = path.join(process.cwd(), "data", "recordings", "latest.json");
    const snap = JSON.parse(await readFile(file, "utf8")) as Snapshot;
    return Date.now() - Date.parse(snap.t) < RECORDER_MAX_AGE_MS ? snap : null;
  } catch {
    return null; // No local recording (e.g. on a fresh clone).
  }
}

/**
 * The board. Prefers the recorder's latest snapshot (it includes executable
 * Jupiter quotes for every token), and falls back to a live snapshot with fair
 * values and indicative pool prices when no fresh recording exists.
 */
export async function getBoardSnapshot(): Promise<BoardSnapshot> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });

  const recorded = await readRecording();
  if (recorded) return { ...recorded, source: "recorder" };
  // Pool data is ~27 calls: seconds on a paid key, over a minute at the free tiers' limits,
  // so keyless and Demo runs show fair values first and premiums once the recorder has run.
  const withPools = coingeckoConfig().plan === "pro";
  const snap = await buildSnapshot(loadUniverse(), { withQuotes: false, withPools });
  return { ...snap, source: "live" };
}

/**
 * One asset with executable quotes for each of its Solana tokens. The recorder's
 * latest reading when it priced them all (instant, and the same numbers as the
 * board); otherwise a live build, which waits on Jupiter's rate limit.
 */
export async function getAssetSnapshot(rwaId: string): Promise<Snapshot | null> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });

  const universe = loadUniverse();
  if (!universe.assets.some((a) => a.rwaId === rwaId)) return null;
  const recorded = await readRecording();
  const fromRecording = recorded ? assetFromRecording(recorded, rwaId) : null;
  if (fromRecording) return fromRecording;
  return buildSnapshot(universe, { rwaIds: [rwaId], withQuotes: true, maxQuotedTokens: 12 });
}
