// Echo server: /ingest logs fields and starts fake "AI pre-processing" (5s);
// /lookup returns 409 until that finishes, then fake word content.
const http = require("http");
const readyAt = new Map(); // url -> timestamp when processing is done

function json(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.method !== "POST") return json(res, 404, {});
    const p = JSON.parse(body);
    if (req.url === "/ingest") {
      console.log(`\n== ${p.pageTitle}\n${p.url}`);
      for (const [k, v] of Object.entries(p.fields)) console.log(`  ${k}: ${JSON.stringify(v)}`);
      readyAt.set(p.url, Date.now() + 5000);
      return json(res, 200, { ok: true, highlight: ["domain", "documents"] });
    }
    if (req.url === "/lookup") {
      const t = readyAt.get(p.url);
      console.log(`lookup "${p.word}" field=${p.field} offset=${p.offset} context=${p.context}`);
      if (t === undefined) return json(res, 409, { error: "Page was never sent. Send it first (Alt+Shift+S)." });
      if (Date.now() < t) return json(res, 409, { error: "Page is still being processed, try again in a moment." });
      return json(res, 200, { content: `Fake translation/explanation of "${p.word}".` });
    }
    json(res, 404, {});
  });
}).listen(8787, "127.0.0.1", () => console.log("listening on http://127.0.0.1:8787"));
