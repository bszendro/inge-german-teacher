import { describe, it, expect } from "vitest";
import { answerTransition, lookupTransition } from "../src/scheduler.ts";

describe("lookupTransition", () => {
  it("makes the entry learning with a 1-day interval, due tomorrow", () => {
    expect(lookupTransition(new Date("2026-03-10T08:30:00.000Z"))).toEqual({
      state: "learning", intervalDays: 1, dueAt: "2026-03-11T08:30:00.000Z",
    });
  });
});

describe("answerTransition", () => {
  const now = new Date("2026-03-10T08:30:00.000Z");

  it.each([
    [1, 3, "learning", "2026-03-13"],
    [3, 7, "learning", "2026-03-17"],
    [7, 16, "learning", "2026-03-26"],
    [16, 35, "known", "2026-04-14"],
    [35, 35, "known", "2026-04-14"],
  ])("correct moves %i days to %i days (%s)", (from, to, state, due) => {
    expect(answerTransition(now, from, "correct")).toEqual({ state, intervalDays: to, dueAt: `${due}T08:30:00.000Z` });
  });

  it.each([
    [21, "learning", "2026-03-31"],
    [22, "known", "2026-04-01"],
  ])("a %i-day interval is %s", (days, state, due) => {
    expect(answerTransition(now, days, "correct-with-hint")).toEqual({ state, intervalDays: days, dueAt: `${due}T08:30:00.000Z` });
  });

  it("correct with hint keeps the interval and pushes the due date out by it", () => {
    expect(answerTransition(now, 7, "correct-with-hint")).toEqual({ state: "learning", intervalDays: 7, dueAt: "2026-03-17T08:30:00.000Z" });
  });

  it.each([1, 7, 35])("a miss at %i days goes back to 1 day, learning", (from) => {
    expect(answerTransition(now, from, "miss")).toEqual({ state: "learning", intervalDays: 1, dueAt: "2026-03-11T08:30:00.000Z" });
  });
});
