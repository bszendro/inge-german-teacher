// Shared extractor. Builds the field text from the DOM text nodes itself (instead of innerText)
// so we can map any (text node, offset) to an exact character offset in the text we send.
// Loaded as a content script and re-injected before each send (idempotent).
(() => {
  if (window.__spikeExtract) return;
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  const INLINE = new Set(["inline", "inline-block", "contents", "ruby", "ruby-text"]);

  function blockOf(el) {
    for (; el && el.parentElement; el = el.parentElement) {
      if (!INLINE.has(getComputedStyle(el).display)) return el;
    }
    return el;
  }

  // Elements matched by a field's selector list, in document order, without elements
  // nested inside another match (their text would otherwise be counted twice).
  window.__spikeRoots = (selectors) => {
    const els = [...document.querySelectorAll(selectors.join(","))];
    return els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
  };

  // roots: array of elements; their text is concatenated, separated by "\n".
  window.__spikeExtract = function extract(roots) {
    const segs = new Map(); // text node -> {start, trimmed}
    let text = "", prevBlock = null;
    for (const root of roots) {
     let pendingBreak = true; // every root starts on a new line
     const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
     while (walker.nextNode()) {
      const n = walker.currentNode, el = n.parentElement;
      if (!el || SKIP.has(el.tagName) || !el.checkVisibility({ visibilityProperty: true })) continue;
      let v = n.nodeValue.replace(/\s+/g, " ");
      const block = blockOf(el);
      if ((pendingBreak || (prevBlock && block !== prevBlock)) && text && !text.endsWith("\n")) {
        text = text.replace(/ $/, "") + "\n";
      }
      let trimmed = 0;
      if (v.startsWith(" ") && (text === "" || /[\s]$/.test(text))) { v = v.slice(1); trimmed = 1; }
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
      // Offset in `text` of position `off` inside text node `node`, or -1 if node isn't in the text.
      offsetOf(node, off) {
        const s = segs.get(node);
        if (!s) return -1;
        const collapsedPrefix = node.nodeValue.slice(0, off).replace(/\s+/g, " ").length;
        return s.start + Math.max(0, collapsedPrefix - s.trimmed);
      },
    };
  };
})();
