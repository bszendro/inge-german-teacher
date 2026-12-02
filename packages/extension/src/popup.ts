// The lookup popup: lives in a closed shadow root so page CSS can't touch it.
// Closes on Esc or a click outside.
import type { LookupResponse } from "@inge/shared";

export type PopupContent =
  | { kind: "loading"; word: string }
  | { kind: "result"; word: string; lookup: LookupResponse }
  | { kind: "error"; word: string; message: string };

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
  else box.append(line(c.lookup.lemma, true), line(c.lookup.gloss), line(c.lookup.translation, false, true));
  root.append(box);
  document.documentElement.append(h);
  host = h;

  const onDown = (e: MouseEvent) => { if (e.composedPath()[0] !== h) closePopup(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePopup(); };
  addEventListener("mousedown", onDown, true);
  addEventListener("keydown", onKey, true);
  cleanup = () => { removeEventListener("mousedown", onDown, true); removeEventListener("keydown", onKey, true); };
}
