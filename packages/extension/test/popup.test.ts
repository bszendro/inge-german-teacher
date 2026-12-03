// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import type { LookupResponse } from "@inge/shared";
import { headline, placePopup, resultSections, variantTag } from "../src/popup.ts";

const base: LookupResponse = {
  entryId: 1, lemma: "Velo", gloss: "bicycle",
  content: {
    version: 2,
    grammar: { article: "das", plural: "Velos", separablePrefix: null },
    variant: "CH", otherVariant: "Fahrrad",
    thisMeaning: { english: "bicycle", hungarian: "kerékpár", examples: ["Mein Velo ist rot.", "Er fährt Velo."] },
    otherMeanings: [],
  },
};

describe("popup text", () => {
  it("shows article, lemma and plural", () => expect(headline(base)).toBe("das Velo (pl. Velos)"));
  it("shows the separable prefix", () => {
    const l = { ...base, lemma: "anfangen", content: { ...base.content, grammar: { article: null, plural: null, separablePrefix: "an" } } };
    expect(headline(l)).toBe("anfangen [sep. prefix: an-]");
  });
  it("tags a Swiss word with the German equivalent", () => expect(variantTag(base.content)).toBe("🇨🇭 Switzerland — 🇩🇪 Fahrrad"));
  it("tags a common word", () => expect(variantTag({ ...base.content, variant: "common", otherVariant: null })).toBe("common"));
});

const lines = (l: LookupResponse) => resultSections(l).map((e) => e.textContent);

describe("popup layout", () => {
  it("puts EN and HU together, then the German examples, then the other meanings", () => {
    const otherMeanings = [
      { english: "to accelerate", reflexive: false, example: "Das Auto beschleunigt." },
      { english: "to quicken", reflexive: true, example: "Sein Puls beschleunigt sich." },
    ];
    const l = { ...base, lemma: "beschleunigen", gloss: "to speed up (a process)", content: {
      ...base.content, variant: "common" as const, otherVariant: null,
      grammar: { article: null, plural: null, separablePrefix: null },
      thisMeaning: { english: "to speed up", hungarian: "felgyorsít", examples: ["Eins.", "Zwei.", "Drei."] },
      otherMeanings,
    } };
    expect(lines(l)).toEqual([
      "beschleunigen", "common",
      "to speed up (a process)", "EN: to speed up", "HU: felgyorsít", "• Eins.", "• Zwei.", "• Drei.",
      "Other meanings",
      "to accelerate", "• Das Auto beschleunigt.",
      "sich beschleunigen: to quicken", "• Sein Puls beschleunigt sich.",
    ]);
  });
  it("does not repeat sich when the lemma is already reflexive", () => {
    const l = { ...base, lemma: "sich erinnern", content: { ...base.content, otherMeanings: [{ english: "to recall", reflexive: true, example: "x" }] } };
    expect(lines(l)).toContain("sich erinnern: to recall");
  });
  it("has no other meanings heading when there are none", () => expect(lines(base)).not.toContain("Other meanings"));
});

describe("popup position", () => {
  const viewport = { width: 1000, height: 800 };
  const size = { width: 326, height: 200 };
  it("opens below the clicked point when it fits there", () =>
    expect(placePopup({ x: 100, y: 100 }, size, viewport)).toEqual({ left: 100, top: 116 }));
  it("moves up only as far as needed to keep its bottom inside the window", () =>
    expect(placePopup({ x: 100, y: 700 }, size, viewport)).toEqual({ left: 100, top: 596 }));
  it("starts at the top margin when it is taller than the window", () =>
    expect(placePopup({ x: 100, y: 100 }, { width: 326, height: 900 }, viewport)).toEqual({ left: 100, top: 4 }));
  it("moves left to keep its right edge inside the window", () =>
    expect(placePopup({ x: 990, y: 100 }, size, viewport)).toEqual({ left: 670, top: 116 }));
  it("keeps the margin at the left edge", () =>
    expect(placePopup({ x: 1, y: 100 }, size, viewport)).toEqual({ left: 4, top: 116 }));
});
