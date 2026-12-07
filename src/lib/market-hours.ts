/**
 * US equity session clock (America/New_York, DST-aware).
 *
 * Sessions for a trading day T:
 *   overnight  20:00 ET on the previous calendar day -> 04:00 ET on T (24/5 venues)
 *   pre        04:00 -> 09:30
 *   regular    09:30 -> 16:00 (13:00 on early-close days)
 *   post       close -> 20:00
 * Anything else (weekends, holidays, Friday 20:00 -> Sunday 20:00) is "closed".
 * When the reference market is shut, onchain stock tokens and perps are the
 * only places price discovery happens.
 */

export type Session = "regular" | "pre" | "post" | "overnight" | "closed";

// NYSE full-day holidays. Keep this list current: add the next year each December.
export const NYSE_HOLIDAYS = new Set<string>([
  // 2026
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
  "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  // 2027
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
  "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);

// 13:00 ET early closes.
export const NYSE_EARLY_CLOSES = new Set<string>(["2026-11-27", "2026-12-24", "2027-11-26"]);

const TZ = "America/New_York";

interface EtParts {
  date: string; // YYYY-MM-DD
  weekday: number; // 0=Sun .. 6=Sat
  minutes: number; // minutes since 00:00 ET
}

const dtf = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  weekday: "short",
});

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function etParts(d: Date): EtParts {
  const p = Object.fromEntries(dtf.formatToParts(d).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekday: WEEKDAYS[p.weekday as string],
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** Add whole days to a YYYY-MM-DD string (calendar arithmetic, no time zones). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isTradingDay(date: string): boolean {
  const wd = weekdayOf(date);
  return wd !== 0 && wd !== 6 && !NYSE_HOLIDAYS.has(date);
}

function closeMinutes(date: string): number {
  return NYSE_EARLY_CLOSES.has(date) ? 13 * 60 : 16 * 60;
}

const OPEN = 9 * 60 + 30;
const PRE = 4 * 60;
const POST_END = 20 * 60;

export function classifySession(now: Date): Session {
  const { date, minutes } = etParts(now);

  if (minutes >= POST_END) {
    // Evening: belongs to the next calendar day's overnight session, if that day trades.
    return isTradingDay(addDays(date, 1)) ? "overnight" : "closed";
  }
  if (!isTradingDay(date)) return "closed";
  if (minutes < PRE) return "overnight";
  if (minutes < OPEN) return "pre";
  if (minutes < closeMinutes(date)) return "regular";
  return "post";
}

/** Convert a wall-clock time in New York to a UTC Date (handles DST). */
export function nyWallTimeToUtc(date: string, minutes: number): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  // Offset of NY from UTC at the guessed instant; iterate once to settle DST edges.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = etParts(new Date(t));
    const [py, pm, pd] = p.date.split("-").map(Number);
    const asUtc = Date.UTC(py, pm - 1, pd, Math.floor(p.minutes / 60), p.minutes % 60);
    t = guess - (asUtc - t);
  }
  return new Date(t);
}

/** The opening and closing bells of a trading day's regular session. */
export function regularSession(date: string): { open: Date; close: Date } {
  return { open: nyWallTimeToUtc(date, OPEN), close: nyWallTimeToUtc(date, closeMinutes(date)) };
}

/** The trading day before `date` (skips weekends and holidays). */
export function previousTradingDay(date: string): string {
  let d = addDays(date, -1);
  for (let i = 0; i < 14 && !isTradingDay(d); i++) d = addDays(d, -1);
  return d;
}

/** Next regular-session open strictly after `now`. */
export function nextRegularOpen(now: Date): Date {
  const { date, minutes } = etParts(now);
  let d = date;
  if (!(isTradingDay(d) && minutes < OPEN)) d = addDays(d, 1);
  for (let i = 0; i < 14 && !isTradingDay(d); i++) d = addDays(d, 1);
  return nyWallTimeToUtc(d, OPEN);
}

export function sessionLabel(s: Session): string {
  switch (s) {
    case "regular":
      return "Regular session";
    case "pre":
      return "Pre-market";
    case "post":
      return "After-hours";
    case "overnight":
      return "Overnight (24/5 venues)";
    case "closed":
      return "US market closed";
  }
}
