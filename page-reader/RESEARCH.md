# Sending page content from the browser to local apps

## Verdict
A Manifest V3 browser extension can do everything requested: read a chosen part of the current page, send it to a localhost process on a hotkey, and manipulate the page based on the reply (highlights, popups). One extension can serve both apps.

## Design decisions (agreed)
| Topic | Decision |
|---|---|
| Browser | Chrome/Chromium, MV3, kept portable to Firefox |
| Transport | HTTP POST to localhost from the background service worker |
| Extracted data | `innerText` of one or more named nodes per page, plus URL and page title |
| Selector config | Manual map `urlPattern -> [{name, selectors: [...]}, ...] -> endpoint` (copy selector from DevTools) |
| Trigger | Hotkey (`commands` API, default Alt+Shift+S) and toolbar button. No auto-send. |
| Routing | One extension, endpoint per config entry |

## How each capability works
- **Read the page:** `chrome.scripting.executeScript` injects a function into the tab. It can use `document.querySelector(sel).innerText`. With `activeTab` permission no broad host access is needed, and it is granted when the user triggers the hotkey or clicks the button.
- **Hotkey:** the `commands` manifest key plus `chrome.commands.onCommand`. The user can rebind at `chrome://extensions/shortcuts`. Chrome limits the number of suggested shortcuts (4), and a suggested key can be skipped if it conflicts, so check the shortcuts page if it doesn't fire.
- **Talk to localhost:** a `fetch` from the service worker, with `host_permissions` for `http://localhost/*`, bypasses CORS. The local server needs no CORS headers. Do not `fetch` from a content script, because that is subject to the page's CORS and mixed-content rules.
- **Return channel (page manipulation):** the app replies in the HTTP response (for example `{highlight: [...]}`) and the extension applies it with another injected function. Alternatives are a WebSocket or polling, needed only if the app must push changes later (see Open questions).
- **Highlights and popups:** a DOM TreeWalker over text nodes, wrapping matches in `<mark>` elements. Hover popups are a content-script-owned element, ideally inside a Shadow DOM so the page's CSS doesn't break it. This is the same technique dictionary and translation extensions use.

## Payload shape
```json
{ "url": "...", "pageTitle": "...", "fields": { "title": "Backend Dev", "description": "..." } }
```
All fields are required: if any selector matches nothing, nothing is sent and the badge shows `ERR` with the missing field names in the console. Highlights apply to every field.

## Word lookup (hold key, click word, popup)
Possible with a plain extension, and implemented in the spike (`spike/extension/lookup.js`). It is a manifest content script on `<all_urls>` that asks the service worker whether the URL matches a config entry with a `lookupEndpoint` and stays inert otherwise, so lookup works right after page load (it just returns "still processing" errors until the backend is ready). Trade-off: Chrome shows a broad "read all sites" install warning; narrow `matches` in the manifest to your sites to avoid it. The check runs once at load, so SPA navigations to a new URL are not re-evaluated.
- **Hold a key:** `keydown`/`keyup` listeners in an injected content script toggle a mode. Cursor `help` (arrow with `?`) is set with a CSS class on `<html>`; `blur` resets the mode so it can't get stuck.
- **Word under pointer:** `document.caretPositionFromPoint` (or `caretRangeFromPoint`) gives the text node and offset; expand to word boundaries with a Unicode letter regex (umlauts, ß). Check the pointer is really over the word's client rects.
- **Highlight:** the CSS Custom Highlight API (`CSS.highlights`) highlights the range without changing the DOM, so it doesn't fight with the page or the earlier `<mark>`s.
- **Click:** captured in the capture phase, `preventDefault` so links under the word aren't followed. The content script messages the service worker, which POSTs `{url, word}` to `lookupEndpoint`.
- **Not ready yet:** the backend answers `409 {error}`; the service worker passes `{ok:false,error}` back and the popup shows the message in red. No WebSocket needed. Later, a WebSocket (or the same polling) can be added without changing the UI.
- **Popup:** a closed Shadow DOM element positioned at the click, so page CSS can't break it. Esc or a click elsewhere closes it.

Caveat on **Alt**: on Windows, pressing Alt alone focuses the browser menu bar, and on many Linux desktops Alt+click is grabbed by the window manager to move windows. If either bites, change `LOOKUP_KEY` in `lookup.js` (Control and Shift both work; Ctrl+click is harmless because the click is cancelled).

## Telling the AI exactly which word was clicked
Decision: send an **offset into the field text**, plus the word and a ±100-char context snippet.
```json
POST lookupEndpoint  { "url": "...", "field": "description", "word": "Haus", "offset": 1234, "context": "...ein Haus..." }
```
- `offset` is a character position in the exact `fields[field]` string the backend received earlier, so it is unambiguous even if the sentence repeats. The backend can underline the word itself (`text[:offset] + "[" + word + "]" + text[offset+len(word):]`).
- To make offsets exact, the extension no longer uses `innerText`. `extract.js` builds the field text from the DOM text nodes (whitespace collapsed, `\n` between block elements, hidden/script/style skipped), keeping a node-to-offset map. The word is re-checked against the text (`text.substr(offset, len) === word`) before sending; on mismatch the popup shows an error. Tested against a jsdom sample (11 words, 0 mismatches). Not yet tested in real Chrome.
- Lookup and highlighting only work inside the configured fields; clicks elsewhere behave normally.
- Offsets are JavaScript UTF-16 code units. If the backend is Python/Go, they differ from code point / byte indexes for characters outside the BMP (e.g. emoji). German letters are fine.
- Limits of the extractor: `<br>` does not produce a newline and `white-space: pre` is collapsed. This only affects the look of the text, never the offsets.
- The text is built when you send and rebuilt on click. If the page content changes in between, offsets could drift.

## Fields made of several page blocks
A field has a **list** of CSS selectors: `{ "name": "body", "selectors": [".headline", ".article p"] }`. All matches are collected in document order (elements nested inside another match are dropped so text isn't duplicated) and concatenated with `\n` between them. A field is missing (and the send is refused) if the combined text is empty. The old single `selector` key is still accepted. For lookup, a click inside any block of a field gives `{field, offset}` into that field's combined text; the offset map covers all blocks at once, so this was not hard. Tested in jsdom with overlapping and nested selectors (0 mismatches); not yet in Chrome.

## Caveats
- The service worker is ephemeral in MV3. It is fine for request/response, but a long-lived WebSocket there needs keep-alive tricks. Prefer request/response, or hold the socket in a content script (subject to mixed-content rules on https pages; `ws://localhost` is generally treated as a secure context in Chrome, so verify).
- Pages that render with JavaScript after load may not have the node at trigger time. Selector lookup happens at trigger time, which avoids most of this, since you trigger manually.
- Sites that re-render the DOM (SPAs) can discard injected highlights. Fix with a `MutationObserver` re-apply.
- Bind the local server to `127.0.0.1` only. Any local process, and any web page, can POST to it. Consider a shared token header set by the extension.
- Loading unpacked: `chrome://extensions` -> Developer mode -> Load unpacked -> `spike/extension`.

## Spike
`spike/` contains a runnable proof of the riskiest path:
- `spike/extension/`: manifest, `config.json`, `background.js` (trigger, extract, POST, highlight)
- `spike/server/server.js`: echo server on `127.0.0.1:8787` that replies with words to highlight

Status: the server was smoke-tested with curl. **The extension itself is not tested.** There is no browser in this environment, so it still needs a manual run in Chrome (steps below).

Try it:
1. `node spike/server/server.js`
2. Load `spike/extension` unpacked in Chrome.
3. Open https://example.com and press Alt+Shift+S (or click the toolbar icon).
4. Expect the server to log the page text, the badge to show OK, and "domain" and "documents" to be highlighted.

## Open questions (next round)
1. **Return channel:** is request/response enough for the language app, or does it need to push to the page later (WebSocket)? The language app's analysis is slow (AI), so the reply may arrive well after the POST. A job-id plus poll, or a WebSocket, may fit better.
2. **Popup UI:** what should the hover popup show (translation, a "known" button that posts back)? If it posts back, the page-side code needs a message path to the service worker.
3. **Config storage:** move from the bundled `config.json` to an options page or `chrome.storage` once it works.
4. **Auth:** shared-secret header between extension and local apps?
5. **Terms of service:** manual, user-triggered capture of pages you are already viewing is far from a crawler, but check each site's terms if you plan to store the content.
