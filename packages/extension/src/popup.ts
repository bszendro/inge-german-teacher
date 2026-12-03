// The lookup popup: lives in a closed shadow root so page CSS can't touch it.
// Stays fully inside the window. Closes on Esc or a click outside.
import type { EntryContent, LookupResponse } from "@inge/shared";

export type PopupContent =
  | { kind: "loading"; word: string }
  | { kind: "result"; word: string; lookup: LookupResponse }
  | { kind: "error"; word: string; message: string };

export const FLAG = { DE: "🇩🇪", CH: "🇨🇭" } as const;

/** Header line: article/gender, lemma, plural, separable prefix. */
export function headline(l: LookupResponse): string {
  const g = l.content.grammar;
  return [g.article, l.lemma, g.plural ? `(pl. ${g.plural})` : "", g.separablePrefix ? `[sep. prefix: ${g.separablePrefix}-]` : ""]
    .filter(Boolean).join(" ");
}

export function variantTag(c: EntryContent): string {
  if (c.variant === "common") return "common";
  return `${FLAG[c.variant]} ${c.variant === "DE" ? "Germany" : "Switzerland"}`
    + (c.otherVariant ? ` — ${FLAG[c.variant === "DE" ? "CH" : "DE"]} ${c.otherVariant}` : "");
}

export function resultSections(l: LookupResponse): HTMLElement[] {
  const el = (tag: string, text: string, css = "") => {
    const d = document.createElement(tag);
    d.textContent = text;
    d.style.cssText = css;
    return d;
  };
  const muted = "color:#666;font-size:12px;";
  const t = l.content.thisMeaning;
  const out = [
    el("b", headline(l), "display:block;font-size:16px"),
    el("div", variantTag(l.content), muted),
    el("div", `${l.gloss}`, "margin-top:6px;font-weight:600"),
    el("div", `EN: ${t.english}`),
    el("div", `HU: ${t.hungarian}`),
    ...t.examples.map((e) => el("div", `• ${e}`, muted)),
  ];
  if (l.content.otherMeanings.length) {
    out.push(el("div", "Other meanings", "margin-top:8px;font-weight:600"));
    const reflexiveLemma = l.lemma.startsWith("sich ") ? l.lemma : `sich ${l.lemma}`;
    for (const m of l.content.otherMeanings) {
      out.push(el("div", m.reflexive ? `${reflexiveLemma}: ${m.english}` : m.english), el("div", `• ${m.example}`, muted));
    }
  }
  return out;
}

interface Size { width: number; height: number }

const BELOW = 16; // gap between the clicked point and the popup
const MARGIN = 4; // kept free between the popup and the window edge
const MAX_WIDTH = 326; // outer width: 300 of text plus padding and border

const fit = (wanted: number, length: number, available: number) =>
  Math.max(MARGIN, Math.min(wanted, available - MARGIN - length));

/** Top-left corner of a popup of `size` opened by a click at `point`. */
export function placePopup(point: { x: number; y: number }, size: Size, viewport: Size): { left: number; top: number } {
  return { left: fit(point.x, size.width, viewport.width), top: fit(point.y + BELOW, size.height, viewport.height) };
}

let host: HTMLElement | null = null;
let cleanup: (() => void) | null = null;

export function closePopup() {
  cleanup?.();
  cleanup = null;
  host?.remove();
  host = null;
}

export function showPopup(x: number, y: number, c: PopupContent) {
  closePopup();
  const h = document.createElement("div");
  h.style.cssText = "all:initial;position:fixed;z-index:2147483647;left:0;top:0";
  const root = h.attachShadow({ mode: "closed" });
  const box = document.createElement("div");
  // The size caps are percentages of the window without its page scrollbars, and follow resizing.
  const cap = `calc(100% - ${2 * MARGIN}px)`;
  box.style.cssText = `position:fixed;left:0;top:0;box-sizing:border-box;
    max-width:min(${MAX_WIDTH}px,${cap});max-height:${cap};overflow:auto;overscroll-behavior:contain;overflow-wrap:break-word;
    padding:10px 12px;border-radius:8px;font:14px/1.4 system-ui,sans-serif;
    background:${c.kind === "error" ? "#fde8e8" : "#fff"};color:#222;border:1px solid #888;
    box-shadow:0 4px 16px rgba(0,0,0,.25)`;
  const line = (text: string, bold = false, muted = false) => {
    const d = document.createElement(bold ? "b" : "div");
    d.textContent = text;
    if (muted) d.style.color = "#666";
    if (bold) d.style.display = "block";
    return d;
  };
  if (c.kind === "loading") box.append(line(c.word, true), line("…", false, true));
  else if (c.kind === "error") box.append(line(c.word, true), line(c.message));
  else box.append(...resultSections(c.lookup));
  root.append(box);
  document.documentElement.append(h);
  host = h;
  // Placed after it is in the page, because only then does it have a size.
  const view = document.scrollingElement ?? document.documentElement; // client size excludes scrollbars
  const pos = placePopup({ x, y }, box.getBoundingClientRect(), { width: view.clientWidth, height: view.clientHeight });
  box.style.left = `${pos.left}px`;
  box.style.top = `${pos.top}px`;

  const onDown = (e: MouseEvent) => { if (e.composedPath()[0] !== h) closePopup(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePopup(); };
  addEventListener("mousedown", onDown, true);
  addEventListener("keydown", onKey, true);
  cleanup = () => { removeEventListener("mousedown", onDown, true); removeEventListener("keydown", onKey, true); };
}
