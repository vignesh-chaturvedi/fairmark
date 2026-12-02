import { describe, expect, it } from "vitest";
import {
  NYSE_EARLY_CLOSES,
  NYSE_HOLIDAYS,
  classifySession,
  nextRegularOpen,
  nyWallTimeToUtc,
  weekdayOf,
} from "../src/lib/market-hours";

const at = (iso: string) => classifySession(new Date(iso));

describe("classifySession (winter, EST = UTC-5)", () => {
  it("regular hours on a weekday", () => expect(at("2026-12-01T19:31:00Z")).toBe("regular")); // Tue 14:31 ET
  it("pre-market", () => expect(at("2026-12-07T13:00:00Z")).toBe("pre")); // Mon 08:00 ET
  it("after-hours", () => expect(at("2026-12-07T21:30:00Z")).toBe("post")); // Mon 16:30 ET
  it("weekend is closed", () => expect(at("2026-12-05T15:00:00Z")).toBe("closed")); // Sat
  it("Sunday afternoon is closed", () => expect(at("2026-12-06T23:30:00Z")).toBe("closed")); // Sun 18:30 ET
  it("Sunday 20:30 ET is the overnight session", () => expect(at("2026-12-07T01:30:00Z")).toBe("overnight"));
  it("Monday 02:00 ET is overnight", () => expect(at("2026-12-07T07:00:00Z")).toBe("overnight"));
  it("Friday 20:30 ET is closed", () => expect(at("2026-12-12T01:30:00Z")).toBe("closed"));
  it("early close on Christmas Eve", () => {
    expect(at("2026-12-24T17:30:00Z")).toBe("regular"); // 12:30 ET
    expect(at("2026-12-24T18:30:00Z")).toBe("post"); // 13:30 ET
  });
  it("Christmas is closed, including the evening before", () => {
    expect(at("2026-12-25T15:00:00Z")).toBe("closed");
    expect(at("2026-12-25T01:30:00Z")).toBe("closed"); // Dec 24 20:30 ET
  });
});

describe("classifySession (summer, EDT = UTC-4)", () => {
  it("09:15 EDT is pre-market", () => expect(at("2026-07-15T13:15:00Z")).toBe("pre"));
  it("09:45 EDT is regular", () => expect(at("2026-07-15T13:45:00Z")).toBe("regular"));
  it("15:59 EDT is regular, 16:00 is post", () => {
    expect(at("2026-07-15T19:59:00Z")).toBe("regular");
    expect(at("2026-07-15T20:00:00Z")).toBe("post");
  });
});

describe("nextRegularOpen", () => {
  it("from Saturday goes to Monday 09:30 ET", () =>
    expect(nextRegularOpen(new Date("2026-12-05T15:00:00Z")).toISOString()).toBe("2026-12-07T14:30:00.000Z"));
  it("skips Christmas and the weekend", () =>
    expect(nextRegularOpen(new Date("2026-12-24T18:30:00Z")).toISOString()).toBe("2026-12-28T14:30:00.000Z"));
  it("uses EDT in summer", () =>
    expect(nextRegularOpen(new Date("2026-07-17T21:00:00Z")).toISOString()).toBe("2026-07-20T13:30:00.000Z"));
  it("before the open on a trading day returns the same day", () =>
    expect(nextRegularOpen(new Date("2026-12-07T13:00:00Z")).toISOString()).toBe("2026-12-07T14:30:00.000Z"));
});

describe("calendar data", () => {
  it("every holiday and early close falls on a weekday", () => {
    for (const d of [...NYSE_HOLIDAYS, ...NYSE_EARLY_CLOSES]) {
      const wd = weekdayOf(d);
      expect(wd, d).toBeGreaterThanOrEqual(1);
      expect(wd, d).toBeLessThanOrEqual(5);
    }
  });
  it("converts New York wall time across the DST switch", () => {
    expect(nyWallTimeToUtc("2026-03-06", 570).toISOString()).toBe("2026-03-06T14:30:00.000Z"); // EST
    expect(nyWallTimeToUtc("2026-03-09", 570).toISOString()).toBe("2026-03-09T13:30:00.000Z"); // EDT
  });
});
