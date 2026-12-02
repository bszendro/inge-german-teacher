// Trigger: hotkey or toolbar click -> find config for tab URL -> extract in page -> POST to localhost
// -> apply the response (optional highlight list) in the page.
async function loadConfig() {
  const res = await fetch(chrome.runtime.getURL("config.json"));
  const config = await res.json();
  for (const c of config)
    for (const f of c.fields) f.selectors ??= [f.selector]; // accept single "selector" too
  return config;
}

async function sendPage(tab) {
  const config = await loadConfig();
  const entry = config.find((c) => new RegExp(c.urlPattern).test(tab.url));
  if (!entry) return notify(tab, "No config for this URL");

  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["extract.js"] });
  const [{ result: payload }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (fields) => {
      const out = {};
      const missing = [];
      for (const { name, selectors } of fields) {
        const roots = window.__spikeRoots(selectors);
        const text = roots.length ? window.__spikeExtract(roots).text : "";
        if (text) out[name] = text;
        else missing.push(name);
      }
      return { url: location.href, pageTitle: document.title, fields: out, missing };
    },
    args: [entry.fields],
  });
  // All fields are required: send nothing if any selector matches nothing.
  if (payload.missing.length)
    return notify(tab, "Missing fields: " + payload.missing.join(", "));
  delete payload.missing;

  let reply;
  try {
    const r = await fetch(entry.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    reply = await r.json();
  } catch (e) {
    return notify(tab, "Local app unreachable: " + e.message);
  }
  const chars = Object.values(payload.fields).reduce((n, v) => n + v.length, 0);
  notify(tab, `Sent ${chars} chars`);

  if (Array.isArray(reply.highlight) && reply.highlight.length) {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: highlightWords,
      args: [entry.fields.flatMap((f) => f.selectors), reply.highlight],
    });
  }
}

// Runs in the page. Wraps matching words in <mark> with a hover tooltip.
function highlightWords(selectors, words) {
  for (const root of window.__spikeRoots(selectors)) highlightIn(root, words);
  function highlightIn(root, words) {
  const re = new RegExp("\\b(" + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\b", "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    if (!re.test(n.nodeValue) || n.parentElement.closest("mark[data-spike]")) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    while ((m = re.exec(n.nodeValue))) {
      frag.append(n.nodeValue.slice(last, m.index));
      const mark = document.createElement("mark");
      mark.dataset.spike = "1";
      mark.textContent = m[0];
      mark.title = "unknown word: " + m[0]; // real app: custom popup
      frag.append(mark);
      last = m.index + m[0].length;
    }
    frag.append(n.nodeValue.slice(last));
    n.replaceWith(frag);
  }
  }
}

function notify(tab, msg) {
  console.log("[spike]", msg);
  chrome.action.setBadgeText({ tabId: tab.id, text: msg.startsWith("Sent") ? "OK" : "ERR" });
  setTimeout(() => chrome.action.setBadgeText({ tabId: tab.id, text: "" }), 2500);
}

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "send-page") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) sendPage(tab);
});
chrome.action.onClicked.addListener(sendPage);

// Word lookup requested by lookup.js. Errors (e.g. page not pre-processed yet) are
// returned to the page as {ok:false, error} and shown in the popup.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "lookup-enabled") {
    loadConfig().then((config) => {
      const e = config.find((c) => c.lookupEndpoint && new RegExp(c.urlPattern).test(msg.url));
      sendResponse(e ? e.fields : null); // field list tells the page where lookup is allowed
    });
    return true;
  }
  if (msg.type !== "lookup") return;
  (async () => {
    try {
      const config = await loadConfig();
      const entry = config.find((c) => new RegExp(c.urlPattern).test(msg.url));
      if (!entry?.lookupEndpoint) return sendResponse({ ok: false, error: "No lookupEndpoint configured" });
      const r = await fetch(entry.lookupEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: msg.url, field: msg.field, word: msg.word, offset: msg.offset, context: msg.context }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) return sendResponse({ ok: false, error: body.error || `Server error ${r.status}` });
      sendResponse({ ok: true, content: body.content });
    } catch (e) {
      sendResponse({ ok: false, error: "Local app unreachable: " + e.message });
    }
  })();
  return true; // async response
});
