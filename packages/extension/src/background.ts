import type { CaptureRequest } from "@inge/shared";
import { findSite, postCapture } from "./capture.ts";
import { loadSettings } from "./options.ts";
import type { FieldSpec } from "./extract.ts";

function badge(tabId: number, text: "OK" | "ERR") {
  void chrome.action.setBadgeText({ tabId, text });
  void chrome.action.setBadgeBackgroundColor({ tabId, color: text === "OK" ? "#2e7d32" : "#c62828" });
  setTimeout(() => void chrome.action.setBadgeText({ tabId, text: "" }), 2500);
}

async function capture(tab: chrome.tabs.Tab) {
  if (tab.id === undefined || !tab.url) return;
  try {
    // Settings are read on every capture, so option changes apply immediately.
    const settings = await loadSettings(chrome.storage.local);
    const site = findSite(settings, tab.url);
    if (!site) throw new Error("site is not configured");

    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (specs: FieldSpec[]) => window.__ingeCapture!(specs),
      args: [site.fields],
    });
    if (!result) throw new Error("page returned no result");
    if (result.missing.length) throw new Error(`missing fields: ${result.missing.join(", ")}`);

    const req: CaptureRequest = { url: result.url, title: result.title, variant: site.variant, fields: result.fields };
    const res = await postCapture(settings.token, req);
    console.log(`[inge] article ${res.articleId} ${res.status}`);
    badge(tab.id, "OK");
  } catch (e) {
    console.warn("[inge] capture failed:", (e as Error).message);
    badge(tab.id, "ERR");
  }
}

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "quiz") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await capture(tab);
});
chrome.action.onClicked.addListener((tab) => void capture(tab));
