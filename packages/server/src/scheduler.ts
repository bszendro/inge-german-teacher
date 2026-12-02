// Pure scheduling functions. They take "now" and never read the clock themselves.

export type EntryState = "learning" | "known";
export interface Schedule { state: EntryState; intervalDays: number; dueAt: string }

const DAY_MS = 24 * 60 * 60 * 1000;

/** A new or re-looked-up entry: learning, 1-day interval, due tomorrow. */
export function lookupTransition(now: Date): Schedule {
  return { state: "learning", intervalDays: 1, dueAt: new Date(now.getTime() + DAY_MS).toISOString() };
}
