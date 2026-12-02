import { loadSettings, saveSettings } from "./options.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const token = $<HTMLInputElement>("token");
const sites = $<HTMLTextAreaElement>("sites");
const status = $("status");

const show = (msg: string, ok: boolean) => { status.textContent = msg; status.className = ok ? "ok" : "err"; };

void loadSettings(chrome.storage.local).then((s) => {
  token.value = s.token;
  sites.value = JSON.stringify(s.sites, null, 2);
});

$("save").addEventListener("click", async () => {
  const r = await saveSettings(chrome.storage.local, token.value, sites.value);
  show(r.ok ? "Saved." : r.error, r.ok);
});
