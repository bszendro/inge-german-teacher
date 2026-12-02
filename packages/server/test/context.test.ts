import { describe, it, expect } from "vitest";
import { buildContext } from "../src/context.ts";

describe("buildContext", () => {
  const text = "Erster Absatz. Mit zwei Sätzen.\nEr fängt morgen an. Dann geht er heim.";
  it("takes the paragraph containing the word and marks the word in its sentence", () => {
    const offset = text.indexOf("fängt");
    const c = buildContext("Titel", text, offset, "fängt");
    expect(c.title).toBe("Titel");
    expect(c.paragraph).toBe("Er fängt morgen an. Dann geht er heim.");
    expect(c.markedSentence).toBe("Er «fängt» morgen an.");
  });
  it("limits a very long paragraph to the sentence ±2 sentences", () => {
    const sentences = Array.from({ length: 40 }, (_, i) => `Satz Nummer ${i} steht hier und füllt den Absatz auf.`);
    const para = sentences.join(" ");
    const offset = para.indexOf("Nummer 20");
    const c = buildContext("T", para, offset, "Nummer");
    expect(c.paragraph).toBe(sentences.slice(18, 23).join(" "));
    expect(c.markedSentence).toBe("Satz «Nummer» 20 steht hier und füllt den Absatz auf.");
  });
});
