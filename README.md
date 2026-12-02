# Inge

Personal German vocabulary teacher. See `GLOSSARY.md`.

- `npm install` · `npm test` · `npm run typecheck`
- `npm start` — server on 127.0.0.1:8787; prints the token on first start (stored in `data/token`, DB in `data/inge.db`)
- `npm run build` — bundles the Chrome extension to `packages/extension/dist`; load it unpacked at `chrome://extensions`
- Extension options page: paste the token and the site list, e.g.
  `[{"urlPattern":"^https://www\\.watson\\.ch/","variant":"CH","fields":[{"name":"article","selectors":["h2.watson-snippet__title","p.watson-snippet__text"]}]}]`
- Hotkey Alt+Shift+Q (or toolbar button) captures the article; badge shows OK or ERR.
