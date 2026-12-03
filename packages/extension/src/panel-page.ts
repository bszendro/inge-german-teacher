import { loadSettings } from "./options.ts";
import { mountPanel } from "./panel.ts";
import { findSite, siteList } from "./sites.ts";
import { checkStatus } from "./status-client.ts";

void (async () => {
  const [{ token, sites }, [tab]] = await Promise.all([
    loadSettings(chrome.storage.local),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  mountPanel(document.body, {
    sites: siteList(sites),
    onConfiguredPage: Boolean(tab?.url && findSite(sites, tab.url)),
    checkStatus: () => checkStatus(token),
    requestQuiz: () => chrome.runtime.sendMessage({ type: "quiz", tabId: tab.id, url: tab.url }),
    openTab: (url) => void chrome.tabs.create({ url }),
    openOptions: () => void chrome.runtime.openOptionsPage(),
  });
})();
