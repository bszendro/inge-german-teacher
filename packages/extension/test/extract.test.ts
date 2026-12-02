// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { findRoots, extractField, captureFields } from "../src/extract.ts";

const html = (s: string) => { document.body.innerHTML = s; };

beforeEach(() => html(""));

describe("extractField", () => {
  it("joins several selectors in document order, one block per line", () => {
    html(`<h2 class="t">Titel</h2><div class="lead">Der Vorspann.</div><p class="x">Text eins.</p><p class="x">Text zwei.</p>`);
    const f = extractField(findRoots(document, [".x", ".t", ".lead"]));
    expect(f.text).toBe("Titel\nDer Vorspann.\nText eins.\nText zwei.");
  });

  it("drops matches nested inside another match, so text is not duplicated", () => {
    html(`<div class="a"><p class="b">Innen <b class="b">fett</b> Ende</p></div>`);
    const roots = findRoots(document, [".a", ".b"]);
    expect(roots).toHaveLength(1);
    expect(extractField(roots).text).toBe("Innen fett Ende");
  });

  it("handles partially overlapping selector lists without duplicating elements", () => {
    html(`<p class="a b">Einmal</p>`);
    expect(extractField(findRoots(document, [".a", ".b"])).text).toBe("Einmal");
  });

  it("keeps umlauts and ß intact and collapses whitespace", () => {
    html(`<p class="a">  Die   Straße\n  ist groß, schön und  übergroß. </p>`);
    expect(extractField(findRoots(document, [".a"])).text).toBe("Die Straße ist groß, schön und übergroß.");
  });

  it("skips hidden, script and style content", () => {
    html(`<div class="a">Sichtbar<span style="display:none"> versteckt</span><script>var x=1</script><style>p{}</style></div>`);
    expect(extractField(findRoots(document, [".a"])).text).toBe("Sichtbar");
  });

  it("maps a DOM position back to the same field offset (umlauts, ß, several blocks)", () => {
    html(`<h2 class="t">Grüße</h2><p class="x">Die <em>Straße</em>   ist\n groß.</p><p class="x">Zweiter Absatz: Äpfel.</p>`);
    const f = extractField(findRoots(document, [".t", ".x"]));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let checked = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      for (const word of node.nodeValue!.matchAll(/\p{L}+/gu)) {
        const off = f.offsetOf(node, word.index!);
        expect(off, word[0]).toBeGreaterThanOrEqual(0);
        expect(f.text.substr(off, word[0].length)).toBe(word[0]);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });

  it("returns -1 for a node that is not part of the field", () => {
    html(`<p class="a">Drin</p><p id="out">Draußen</p>`);
    const f = extractField(findRoots(document, [".a"]));
    expect(f.offsetOf(document.getElementById("out")!.firstChild!, 0)).toBe(-1);
  });
});

describe("captureFields", () => {
  it("reports fields whose selectors match nothing as missing", () => {
    html(`<h1>Titel</h1>`);
    const r = captureFields(document, [
      { name: "title", selectors: ["h1"] },
      { name: "body", selectors: [".nope", ".nada"] },
    ]);
    expect(r.fields).toEqual({ title: "Titel" });
    expect(r.missing).toEqual(["body"]);
  });
});
