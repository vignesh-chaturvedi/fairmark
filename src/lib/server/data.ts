import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";
import { buildSnapshot, type Snapshot } from "../snapshot";
import { loadUniverse } from "../universe";

export type BoardSource = "recorder" | "live";
export type BoardSnapshot = Snapshot & { source: BoardSource };

const RECORDER_MAX_AGE_MS = 15 * 60 * 1000;

/**
 * The board. Prefers the recorder's latest snapshot (it includes executable
 * Jupiter quotes for every token), and falls back to a live snapshot with fair
 * values and indicative pool prices when no fresh recording exists.
 */
export async function getBoardSnapshot(): Promise<BoardSnapshot> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });

  try {
    const file = path.join(process.cwd(), "data", "recordings", "latest.json");
    const snap = JSON.parse(await readFile(file, "utf8")) as Snapshot;
    if (Date.now() - Date.parse(snap.t) < RECORDER_MAX_AGE_MS) return { ...snap, source: "recorder" };
  } catch {
    // No local recording (e.g. on a fresh deploy): compute live below.
  }
  const snap = await buildSnapshot(loadUniverse(), { withQuotes: false });
  return { ...snap, source: "live" };
}

/** One asset, live, with executable quotes for each of its Solana tokens. */
export async function getAssetSnapshot(rwaId: string): Promise<Snapshot | null> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });

  const universe = loadUniverse();
  if (!universe.assets.some((a) => a.rwaId === rwaId)) return null;
  return buildSnapshot(universe, { rwaIds: [rwaId], withQuotes: true, maxQuotedTokens: 12 });
}
