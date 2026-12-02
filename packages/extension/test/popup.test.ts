import { describe, it, expect } from "vitest";
import type { LookupResponse } from "@inge/shared";
import { headline, variantTag } from "../src/popup.ts";

const base: LookupResponse = {
  lookupId: 1, entryId: 1, lemma: "Velo", gloss: "bicycle",
  content: {
    grammar: { article: "das", plural: "Velos", separablePrefix: null },
    variant: "CH", otherVariant: "Fahrrad",
    thisMeaning: { english: "bicycle", englishExamples: ["a", "b"], hungarian: "kerékpár", hungarianExample: "x" },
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
