// Field text extraction. Builds text from DOM text nodes (not innerText) and keeps a
// node -> offset map, so any DOM position maps back to an exact offset in the field text.
// Ported from page-reader/spike/extension/extract.js.

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
const INLINE = new Set(["inline", "inline-block", "contents", "ruby", "ruby-text"]);

export interface FieldSpec { name: string; selectors: string[] }
export interface ExtractedField {
  text: string;
  /** Offset in `text` of position `off` inside text node `node`, or -1 if the node isn't part of it. */
  offsetOf(node: Node, off: number): number;
}

/** Elements matched by the selectors in document order, minus those nested inside another match. */
export function findRoots(doc: Document, selectors: string[]): Element[] {
  if (selectors.length === 0) return [];
  const els = [...doc.querySelectorAll(selectors.join(","))];
  return els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
}

function isVisible(el: Element): boolean {
  const view = el.ownerDocument.defaultView!;
  for (let e: Element | null = el; e; e = e.parentElement) {
    const s = view.getComputedStyle(e);
    if (s.display === "none") return false;
    if (e === el && (s.visibility === "hidden" || s.visibility === "collapse")) return false;
  }
  return true;
}

function blockOf(el: Element): Element {
  const view = el.ownerDocument.defaultView!;
  let cur: Element = el;
  for (; cur.parentElement; cur = cur.parentElement) {
    const d = view.getComputedStyle(cur).display;
    if (d !== "" && !INLINE.has(d)) return cur; // jsdom reports "" for inline elements
  }
  return cur;
}

export function extractField(roots: Element[]): ExtractedField {
  const segs = new Map<Node, { start: number; trimmed: number }>();
  let text = "";
  let prevBlock: Element | null = null;
  for (const root of roots) {
    let pendingBreak = true; // every root starts on a new line
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode as Text;
      const el = n.parentElement;
      if (!el || SKIP.has(el.tagName) || !isVisible(el)) continue;
      let v = n.nodeValue!.replace(/\s+/g, " ");
      const block = blockOf(el);
      if ((pendingBreak || (prevBlock && block !== prevBlock)) && text && !text.endsWith("\n")) {
        text = text.replace(/ $/, "") + "\n";
      }
      let trimmed = 0;
      if (v.startsWith(" ") && (text === "" || /\s$/.test(text))) { v = v.slice(1); trimmed = 1; }
      if (!v) continue;
      segs.set(n, { start: text.length, trimmed });
      text += v;
      prevBlock = block;
      pendingBreak = false;
    }
  }
  text = text.trimEnd();
  return {
    text,
    offsetOf(node, off) {
      const s = segs.get(node);
      if (!s) return -1;
      const collapsedPrefix = node.nodeValue!.slice(0, off).replace(/\s+/g, " ").length;
      return s.start + Math.max(0, collapsedPrefix - s.trimmed);
    },
  };
}

/** Extract every field; a field whose text is empty (or whose selectors match nothing) is missing. */
export function captureFields(doc: Document, specs: FieldSpec[]) {
  const fields: Record<string, string> = {};
  const missing: string[] = [];
  for (const { name, selectors } of specs) {
    const text = extractField(findRoots(doc, selectors)).text;
    if (text) fields[name] = text;
    else missing.push(name);
  }
  return { fields, missing };
}
