// The lookup popup: lives in a closed shadow root so page CSS can't touch it.
// Closes on Esc or a click outside.
import type { EntryContent, LookupResponse } from "@inge/shared";

export type PopupContent =
  | { kind: "loading"; word: string }
  | { kind: "result"; word: string; lookup: LookupResponse }
  | { kind: "error"; word: string; message: string };

const FLAG = { DE: "🇩🇪", CH: "🇨🇭" } as const;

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

function resultSections(l: LookupResponse): HTMLElement[] {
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
    ...t.englishExamples.map((e) => el("div", `• ${e}`, muted)),
    el("div", `HU: ${t.hungarian}`, "margin-top:4px"),
    el("div", `• ${t.hungarianExample}`, muted),
  ];
  if (l.content.otherMeanings.length) {
    out.push(el("div", "Other meanings", "margin-top:8px;font-weight:600"));
    for (const m of l.content.otherMeanings) {
      out.push(el("div", m.english), el("div", `• ${m.example}`, muted));
    }
  }
  return out;
}

let host: HTMLElement | null = null;
let cleanup: (() => void) | null = null;

export function closePopup() {
  cleanup?.();
  cleanup = null;
  host?.remove();
  host = null;
}

/** `onKnew` is called when "I knew this" is pressed; the button shows only on a result. */
export function showPopup(x: number, y: number, c: PopupContent, onKnew?: () => void) {
  closePopup();
  const h = document.createElement("div");
  h.style.cssText = "all:initial;position:fixed;z-index:2147483647;left:0;top:0";
  const root = h.attachShadow({ mode: "closed" });
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:${Math.max(4, Math.min(x, innerWidth - 320))}px;top:${y + 16}px;
    max-width:300px;padding:10px 12px;border-radius:8px;font:14px/1.4 system-ui,sans-serif;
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
  else {
    box.append(...resultSections(c.lookup));
    if (onKnew) {
      const b = document.createElement("button");
      b.textContent = "I knew this";
      b.style.cssText = "margin-top:10px;padding:3px 8px;font:inherit;cursor:pointer";
      b.addEventListener("click", onKnew);
      box.append(b);
    }
  }
  root.append(box);
  document.documentElement.append(h);
  host = h;

  const onDown = (e: MouseEvent) => { if (e.composedPath()[0] !== h) closePopup(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePopup(); };
  addEventListener("mousedown", onDown, true);
  addEventListener("keydown", onKey, true);
  cleanup = () => { removeEventListener("mousedown", onDown, true); removeEventListener("keydown", onKey, true); };
}
