// Content script, loaded on every page but only activates if the URL matches a config entry
// with a lookupEndpoint. Hold LOOKUP_KEY: cursor becomes "?",
// the word under the pointer is highlighted; click it to ask the local app about it.
(async () => {
  if (window.__spikeLookup) return;
  window.__spikeLookup = true;
  const fields = await chrome.runtime.sendMessage({ type: "lookup-enabled", url: location.href });
  if (!fields) return;
  const fieldRoots = (f) => window.__spikeRoots(f.selectors);
  const LOOKUP_KEY = "Alt";
  const WORD_CHAR = /[\p{L}\p{M}'’-]/u;

  const style = document.createElement("style");
  style.textContent = `
    html.spike-lookup, html.spike-lookup * { cursor: help !important; }
    ::highlight(spike-word) { background: #ffe066; color: #000; }`;
  document.documentElement.append(style);

  let active = false, lastX = 0, lastY = 0;

  function setActive(on) {
    if (active === on) return;
    active = on;
    document.documentElement.classList.toggle("spike-lookup", on);
    if (!on) CSS.highlights.delete("spike-word");
    else updateHighlight();
  }

  function wordAt(x, y) {
    let node, offset;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) ({ offsetNode: node, offset } = p);
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) ({ startContainer: node, startOffset: offset } = r);
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return null;
    // Only words inside the configured fields count.
    const field = fields.find((f) => fieldRoots(f).some((r) => r.contains(node)))?.name;
    if (!field) return null;
    const t = node.nodeValue;
    let s = offset, e = offset;
    while (s > 0 && WORD_CHAR.test(t[s - 1])) s--;
    while (e < t.length && WORD_CHAR.test(t[e])) e++;
    if (s === e) return null;
    const range = document.createRange();
    range.setStart(node, s);
    range.setEnd(node, e);
    // Make sure the pointer is actually over the word, not just in the same text node.
    const hit = [...range.getClientRects()].some(
      (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    return hit ? { word: t.slice(s, e), range, node, start: s, field } : null;
  }

  function updateHighlight() {
    const w = wordAt(lastX, lastY);
    if (w) CSS.highlights.set("spike-word", new Highlight(w.range));
    else CSS.highlights.delete("spike-word");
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
    if (!w) return;
    e.preventDefault(); e.stopPropagation(); // don't follow links under the word
    showPopup(e.clientX, e.clientY, w.word, "…");
    // Exact position of the word inside the text that was sent for this field.
    const ex = window.__spikeExtract(fieldRoots(fields.find((f) => f.name === w.field)));
    const offset = ex.offsetOf(w.node, w.start);
    if (offset < 0 || ex.text.substr(offset, w.word.length) !== w.word)
      return showPopup(e.clientX, e.clientY, w.word, "Could not locate the word in the extracted text.", true);
    const context = ex.text.slice(Math.max(0, offset - 100), offset + w.word.length + 100);
    const res = await chrome.runtime.sendMessage({
      type: "lookup", url: location.href, field: w.field, word: w.word, offset, context });
    showPopup(e.clientX, e.clientY, w.word, res.ok ? res.content : res.error, !res.ok);
  }, true);

  // Popup lives in a shadow root so page CSS can't affect it.
  let host;
  function showPopup(x, y, word, text, isError) {
    host?.remove();
    host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;left:0;top:0";
    const root = host.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.style.cssText = `position:fixed;left:${Math.min(x, innerWidth - 320)}px;top:${y + 16}px;
      max-width:300px;padding:10px 12px;border-radius:8px;font:14px/1.4 system-ui,sans-serif;
      background:${isError ? "#fde8e8" : "#fff"};color:#222;border:1px solid #888;
      box-shadow:0 4px 16px rgba(0,0,0,.25)`;
    const h = document.createElement("b"); h.textContent = word;
    const p = document.createElement("div"); p.textContent = text;
    box.append(h, p);
    root.append(box);
    document.documentElement.append(host);
  }
  const close = (e) => { if (host && e.composedPath()[0] !== host) { host.remove(); host = null; } };
  addEventListener("mousedown", (e) => { if (!active) close(e); }, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(e); }, true);
})();
