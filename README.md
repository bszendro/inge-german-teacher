# Inge

Personal German vocabulary teacher. See `GLOSSARY.md`.

- `npm install` · `npm test` · `npm run typecheck`
- `npm start` — server on 127.0.0.1:8787; prints the token on first start (stored in `data/token`, DB in `data/inge.db`)
- `npm run build` — bundles the Chrome extension to `packages/extension/dist`; load it unpacked at `chrome://extensions`
- Extension options page: paste the token.
- Built-in sites: [watson](https://www.watson.ch/) 🇨🇭, [tagesschau](https://www.tagesschau.de/) 🇩🇪, [heise online](https://www.heise.de/news/) 🇩🇪, [Golem](https://www.golem.de/news/) 🇩🇪. Add others on the options page (`name` and `startUrl` are required; the same `urlPattern` as a built-in replaces it), e.g.
  `[{"name":"Example","startUrl":"https://example.org/","urlPattern":"^https://example\\.org/","variant":"DE","fields":[{"name":"article","selectors":["article h1","article p"]}]}]`
- If you saved a site list before the sites were built in, clear it (save `[]`), or it overrides them.
- The toolbar button opens a panel: a notice if something is wrong (no token, server not running, wrong token, no API key), "Quiz me on this article" on a configured page, and the site list (click to open a site).
- Hotkeys: Alt+Shift+Q captures the article and starts a quiz (badge shows ERR on failure). Alt+Shift+C only captures, for debugging and development (badge shows OK or ERR).

- Lookup: set `ANTHROPIC_API_KEY` for the server (optional `INGE_MODEL_FIND_LEMMA`, `INGE_MODEL_RESOLVE_MEANING`, default `claude-haiku-5-5`). On a configured page hold Alt, click a word; Esc or an outside click closes the popup.
- Quiz: answer and Submit on the page it opens. Due entries that are in the article come first; the page says how many due entries weren't in it. Optional `INGE_MODEL_FIND_DUE_ENTRIES` and `INGE_MODEL_WRITE_QUESTIONS` (default `claude-sonnet-5-5`) and `INGE_MODEL_GRADE_ANSWERS` (default `claude-haiku-5-5`).

## Run the server on the same machine as Chrome
The extension talks to `127.0.0.1:8787`, which is Chrome's own loopback. Start the server directly on the host that runs Chrome (Node 26). If it runs inside a container or VM, the connection from Chrome is reset or refused, because the container's loopback is not the host's. Publishing the port would need the server to bind `0.0.0.0`, which Inge deliberately does not do.
