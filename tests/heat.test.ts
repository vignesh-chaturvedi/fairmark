import { describe, expect, it } from "vitest";
import { heat } from "../src/lib/heat";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe("heat", () => {
  it("is neutral inside the fair band and has no colour without a quote", () => {
    expect(heat(0).tone).toBe("fair");
    expect(heat(-15).tone).toBe("fair");
    expect(heat(15).tone).toBe("fair");
    expect(heat(null).tone).toBe("none");
    expect(heat(Number.NaN).tone).toBe("none");
  });

  it("goes blue when cheap and orange when rich, deeper with distance", () => {
    expect(heat(-16).tone).toBe("cheap");
    expect(heat(16).tone).toBe("rich");
    expect(heat(-20).bg).not.toBe(heat(-45).bg);
    expect(heat(-45).bg).not.toBe(heat(-200).bg);
    expect(heat(45).bg).not.toBe(heat(200).bg);
  });

  it("keeps tile text readable at every step", () => {
    for (const v of [null, -300, -45, -20, -5, 0, 5, 20, 45, 300]) {
      const h = heat(v);
      expect(contrast(h.bg, h.fg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
