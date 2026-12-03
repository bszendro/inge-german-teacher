import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist", { recursive: true });
cpSync("static", "dist", { recursive: true });
await build({
  entryPoints: { background: "src/background.ts", content: "src/content.ts", lookup: "src/lookup.ts", "options-page": "src/options-page.ts", "panel-page": "src/panel-page.ts" },
  bundle: true, format: "esm", target: "chrome120", outdir: "dist", logLevel: "info",
});
