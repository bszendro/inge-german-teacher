import { describe, it, expect } from "vitest";
import { lookupTransition } from "../src/scheduler.ts";

describe("lookupTransition", () => {
  it("makes the entry learning with a 1-day interval, due tomorrow", () => {
    expect(lookupTransition(new Date("2026-03-10T08:30:00.000Z"))).toEqual({
      state: "learning", intervalDays: 1, dueAt: "2026-03-11T08:30:00.000Z",
    });
  });
});
