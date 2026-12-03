/**
 * Market-map colours: a diverging blue (cheap) / orange (rich) scale on a light
 * ground. Neutral inside the "fair" band, then three steps each way. Text colour
 * is picked per step so every tile keeps at least 4.5:1 contrast.
 */
import { FAIR_BAND_BPS } from "./format";

export type HeatTone = "cheap" | "fair" | "rich" | "none";

export interface Heat {
  bg: string;
  fg: string;
  tone: HeatTone;
}

/** Step edges in bps, beyond the fair band. */
export const HEAT_STEPS = [FAIR_BAND_BPS, 30, 60] as const;

const CHEAP = ["#c4d7f5", "#2f6cc9", "#1e4f9e"];
const RICH = ["#f7d2b5", "#b9541a", "#8f3d0b"];
const INK = "#121722";
const WHITE = "#ffffff";

export function heat(midBps: number | null | undefined): Heat {
  if (typeof midBps !== "number" || !Number.isFinite(midBps)) return { bg: "#eceff3", fg: "#5b6578", tone: "none" };
  const a = Math.abs(midBps);
  const cheap = midBps < 0;
  // Inside the band: neutral, leaning faintly toward the side it is on.
  if (a <= FAIR_BAND_BPS) return { bg: cheap ? "#e8edf5" : "#f4eee9", fg: INK, tone: "fair" };
  const step = a < HEAT_STEPS[1] ? 0 : a < HEAT_STEPS[2] ? 1 : 2;
  return { bg: (cheap ? CHEAP : RICH)[step], fg: step === 0 ? INK : WHITE, tone: cheap ? "cheap" : "rich" };
}

/** The legend, cheapest to richest. */
export const HEAT_LEGEND: Array<{ bg: string; label: string }> = [
  { bg: CHEAP[2], label: `≤ −${HEAT_STEPS[2]}` },
  { bg: CHEAP[1], label: `−${HEAT_STEPS[1]}` },
  { bg: CHEAP[0], label: `−${HEAT_STEPS[0]}` },
  { bg: "#eceff3", label: "fair" },
  { bg: RICH[0], label: `+${HEAT_STEPS[0]}` },
  { bg: RICH[1], label: `+${HEAT_STEPS[1]}` },
  { bg: RICH[2], label: `≥ +${HEAT_STEPS[2]}` },
];
