import type { CaptureRequest, LookupRequest } from "@inge/shared";
import { postCapture } from "./capture.ts";
import { findSite } from "./sites.ts";
import { lookupWord } from "./lookup-client.ts";
import { createQuiz, type QuizReply } from "./quiz-client.ts";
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
  const site = findSite(settings.sites, url);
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

/** The capture hotkey, for debugging and development. */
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

/** The quiz hotkey and panel button: captures the article, creates a quiz and opens it in a new tab. */
async function startQuiz(tabId: number, url: string): Promise<QuizReply> {
  try {
    const captured = await captureArticle(tabId, url);
    const settings = await loadSettings(chrome.storage.local);
    const quiz = await createQuiz(settings.token, captured);
    if (!quiz.ok) throw new Error(quiz.error);
    await chrome.tabs.create({ url: quiz.quizUrl });
    return { ok: true };
  } catch (e) {
    const error = (e as Error).message;
    console.warn("[inge] quiz failed:", error);
    badge(tabId, "ERR"); // the only sign of failure if the panel isn't open
    return { ok: false, error };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (msg?.type === "lookup-fields") {
    loadSettings(chrome.storage.local).then((s) => sendResponse(findSite(s.sites, String(msg.url))?.fields ?? null));
    return true;
  }
  if (msg?.type === "lookup" && tabId !== undefined) {
    const req: LookupRequest = { url: msg.url, field: msg.field, offset: msg.offset, word: msg.word };
    loadSettings(chrome.storage.local)
      .then((s) => lookupWord(s.token, req, async () => { await captureArticle(tabId, req.url); }))
      .then(sendResponse);
    return true;
  }
  if (msg?.type === "quiz") {
    startQuiz(msg.tabId, msg.url).then(sendResponse);
    return true;
  }
  return false;
});

chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined || !tab.url) return;
  if (cmd === "quiz") await startQuiz(tab.id, tab.url);
  if (cmd === "capture") await capture(tab);
});
