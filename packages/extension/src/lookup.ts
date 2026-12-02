// Content script, injected on every page; it does nothing unless the page matches a configured
// site. Hold the lookup key: cursor becomes "help", the word under the pointer is highlighted
// (CSS Custom Highlight API); click it to look it up.
import { extractField, findRoots, type FieldSpec } from "./extract.ts";
import { closePopup, showPopup } from "./popup.ts";
import { wordBounds } from "./words.ts";
import type { LookupResult, UndoResult } from "./lookup-client.ts";

const LOOKUP_KEY = "Alt";
const HIGHLIGHT = "inge-word";

interface Hit { word: string; range: Range; node: Text; start: number; field: FieldSpec }

(async () => {
  const fields: FieldSpec[] | null = await chrome.runtime.sendMessage({ type: "lookup-fields", url: location.href });
  if (!fields) return;

  const style = document.createElement("style");
  style.textContent = `
    html.inge-lookup, html.inge-lookup * { cursor: help !important; }
    ::highlight(${HIGHLIGHT}) { background: #ffe066; color: #000; }`;
  document.documentElement.append(style);

  let active = false, lastX = 0, lastY = 0;

  function wordAt(x: number, y: number): Hit | null {
    let node: Node | null = null, offset = 0;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) ({ offsetNode: node, offset } = p);
    } else if ((document as any).caretRangeFromPoint) {
      const r: Range | null = (document as any).caretRangeFromPoint(x, y);
      if (r) ({ startContainer: node, startOffset: offset } = r);
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    // Only words inside the configured fields count.
    const field = fields!.find((f) => findRoots(document, f.selectors).some((r) => r.contains(node)));
    if (!field) return null;
    const t = node.nodeValue!;
    const b = wordBounds(t, offset);
    if (!b) return null;
    const range = document.createRange();
    range.setStart(node, b[0]);
    range.setEnd(node, b[1]);
    // The pointer must actually be over the word, not just in the same text node.
    const over = [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    return over ? { word: t.slice(b[0], b[1]), range, node: node as Text, start: b[0], field } : null;
  }

  function updateHighlight() {
    const w = wordAt(lastX, lastY);
    if (w) CSS.highlights.set(HIGHLIGHT, new Highlight(w.range));
    else CSS.highlights.delete(HIGHLIGHT);
  }

  function setActive(on: boolean) {
    if (active === on) return;
    active = on;
    document.documentElement.classList.toggle("inge-lookup", on);
    if (on) updateHighlight(); else CSS.highlights.delete(HIGHLIGHT);
  }

  addEventListener("keydown", (e) => { if (e.key === LOOKUP_KEY) setActive(true); }, true);
  addEventListener("keyup", (e) => { if (e.key === LOOKUP_KEY) setActive(false); }, true);
  addEventListener("blur", () => setActive(false));
  addEventListener("mousemove", (e) => {
    lastX = e.clientX; lastY = e.clientY;
    if (active) updateHighlight();
  }, true);

  addEventListener("click", async (e) => {
    if (!active) return;
    const w = wordAt(e.clientX, e.clientY);
    if (!w) return; // outside configured fields: behave normally
    e.preventDefault(); e.stopPropagation(); // don't follow links under the word
    const { clientX: x, clientY: y } = e;
    showPopup(x, y, { kind: "loading", word: w.word });
    // Exact position of the word inside the text that the server stores for this field.
    const ex = extractField(findRoots(document, w.field.selectors));
    const offset = ex.offsetOf(w.node, w.start);
    if (offset < 0 || !ex.text.startsWith(w.word, offset))
      return showPopup(x, y, { kind: "error", word: w.word, message: "word changed on the page" });
    let res: LookupResult;
    try {
      res = await chrome.runtime.sendMessage({ type: "lookup", url: location.href, field: w.field.name, offset, word: w.word });
    } catch {
      res = { ok: false, error: "lookup failed" };
    }
    if (!res.ok) return showPopup(x, y, { kind: "error", word: w.word, message: res.error });
    const { lookup } = res;
    const knew = async () => {
      let undone: UndoResult;
      try {
        undone = await chrome.runtime.sendMessage({ type: "undo", lookupId: lookup.lookupId });
      } catch {
        undone = { ok: false, error: "undo failed" };
      }
      if (undone?.ok) closePopup();
      else showPopup(x, y, { kind: "error", word: w.word, message: undone?.error ?? "undo failed" });
    };
    showPopup(x, y, { kind: "result", word: w.word, lookup }, knew);
  }, true);

  addEventListener("pagehide", closePopup);
})();
