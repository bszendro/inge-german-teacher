import { describe, it, expect } from "vitest";
import { wordBounds } from "../src/words.ts";

describe("wordBounds", () => {
  const t = "Er fängt gern an, in-Betrieb.";
  it("finds the word around an offset, including its edges", () => {
    expect(wordBounds(t, 4)).toEqual([3, 8]);
    expect(wordBounds(t, 3)).toEqual([3, 8]);
    expect(wordBounds(t, 8)).toEqual([3, 8]);
  });
  it("keeps hyphens inside a word and excludes punctuation", () => {
    expect(wordBounds(t, 20)).toEqual([18, 28]);
  });
  it("returns null between words", () => {
    expect(wordBounds("a  b", 2)).toBeNull();
  });
});
