// Pure scheduling functions. They take "now" and never read the clock themselves.

export type EntryState = "learning" | "known";
export interface Schedule { state: EntryState; intervalDays: number; dueAt: string }

const DAY_MS = 24 * 60 * 60 * 1000;

/** A new or re-looked-up entry: learning, 1-day interval, due tomorrow. */
export function lookupTransition(now: Date): Schedule {
  return { state: "learning", intervalDays: 1, dueAt: new Date(now.getTime() + DAY_MS).toISOString() };
}

const STEPS = [1, 3, 7, 16, 35];
/** An entry is known once its interval passes three weeks. */
const KNOWN_ABOVE_DAYS = 21;

export type Outcome = "correct" | "correct-with-hint" | "miss";

/** The schedule after a graded answer about an entry with the given interval. */
export function answerTransition(now: Date, intervalDays: number, outcome: Outcome): Schedule {
  if (outcome === "miss") return lookupTransition(now);
  const days = outcome === "correct" ? (STEPS.find((s) => s > intervalDays) ?? STEPS.at(-1)!) : intervalDays;
  return {
    state: days > KNOWN_ABOVE_DAYS ? "known" : "learning",
    intervalDays: days,
    dueAt: new Date(now.getTime() + days * DAY_MS).toISOString(),
  };
}
