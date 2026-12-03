# Inge

Personal German vocabulary teacher. See `GLOSSARY.md`.

- `npm install` · `npm test` · `npm run typecheck`
- `npm start` — server on 127.0.0.1:8787; prints the token on first start (stored in `data/token`, DB in `data/inge.db`)
- `npm run build` — bundles the Chrome extension to `packages/extension/dist`; load it unpacked at `chrome://extensions`
- Extension options page: paste the token and the site list, e.g.
  `[{"urlPattern":"^https://www\\.watson\\.ch/","variant":"CH","fields":[{"name":"article","selectors":["h2.watson-snippet__title","p.watson-snippet__text"]}]}]`
- Hotkey Alt+Shift+Q (or toolbar button) captures the article and starts a quiz; badge shows OK or ERR.

- Lookup: set `ANTHROPIC_API_KEY` for the server (optional `INGE_MODEL_FIND_LEMMA`, `INGE_MODEL_RESOLVE_MEANING`, default `claude-haiku-5-5`). On a configured page hold Alt, click a word; Esc or an outside click closes the popup.
- Quiz: answer and Submit on the page it opens. Optional `INGE_MODEL_WRITE_QUESTIONS` (default `claude-sonnet-5-5`) and `INGE_MODEL_GRADE_ANSWERS` (default `claude-haiku-5-5`).

## Run the server on the same machine as Chrome
The extension talks to `127.0.0.1:8787`, which is Chrome's own loopback. Start the server directly on the host that runs Chrome (Node 26). If it runs inside a container or VM, the connection from Chrome is reset or refused, because the container's loopback is not the host's. Publishing the port would need the server to bind `0.0.0.0`, which Inge deliberately does not do.
