import type { CaptureRequest, LookupRequest } from "@inge/shared";
import { findSite, postCapture } from "./capture.ts";
import { lookupWord } from "./lookup-client.ts";
import { createQuiz } from "./quiz-client.ts";
import { loadSettings } from "./options.ts";
import type { FieldSpec } from "./extract.ts";

function badge(tabId: number, text: "OK" | "ERR") {
  void chrome.action.setBadgeText({ tabId, text });
  void chrome.action.setBadgeBackgroundColor({ tabId, color: text === "OK" ? "#2e7d32" : "#c62828" });
  setTimeout(() => void chrome.action.setBadgeText({ tabId, text: "" }), 2500);
}

/** Extracts the configured fields from the tab and sends them to the server. */
async function captureArticle(tabId: number, url: string): Promise<string> {
  // Settings are read on every capture, so option changes apply immediately.
  const settings = await loadSettings(chrome.storage.local);
  const site = findSite(settings, url);
  if (!site) throw new Error("site is not configured");

  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (specs: FieldSpec[]) => window.__ingeCapture!(specs),
    args: [site.fields],
  });
  if (!result) throw new Error("tab returned no result");
  if (result.missing.length) throw new Error(`missing fields: ${result.missing.join(", ")}`);

  const req: CaptureRequest = { url: result.url, title: result.title, variant: site.variant, fields: result.fields };
  const res = await postCapture(settings.token, req);
  console.log(`[inge] article ${res.articleId} ${res.status}`);
  return result.url;
}

async function capture(tab: chrome.tabs.Tab) {
  if (tab.id === undefined || !tab.url) return;
  try {
    await captureArticle(tab.id, tab.url);
    badge(tab.id, "OK");
  } catch (e) {
    console.warn("[inge] capture failed:", (e as Error).message);
    badge(tab.id, "ERR");
  }
}

/** The quiz hotkey: captures the article if needed, creates a quiz and opens it in a new tab. */
async function startQuiz(tab: chrome.tabs.Tab) {
  if (tab.id === undefined || !tab.url) return;
  try {
    const captured = await captureArticle(tab.id, tab.url);
    const settings = await loadSettings(chrome.storage.local);
    const quiz = await createQuiz(settings.token, captured);
    if (!quiz.ok) throw new Error(quiz.error);
    await chrome.tabs.create({ url: quiz.quizUrl });
  } catch (e) {
    console.warn("[inge] quiz failed:", (e as Error).message);
    badge(tab.id, "ERR");
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (msg?.type === "lookup-fields") {
    loadSettings(chrome.storage.local).then((s) => sendResponse(findSite(s, String(msg.url))?.fields ?? null));
    return true;
  }
  if (msg?.type === "lookup" && tabId !== undefined) {
    const req: LookupRequest = { url: msg.url, field: msg.field, offset: msg.offset, word: msg.word };
    loadSettings(chrome.storage.local)
      .then((s) => lookupWord(s.token, req, async () => { await captureArticle(tabId, req.url); }))
      .then(sendResponse);
    return true;
  }
  return false;
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "quiz") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) await startQuiz(tab);
});
chrome.action.onClicked.addListener((tab) => void capture(tab));
