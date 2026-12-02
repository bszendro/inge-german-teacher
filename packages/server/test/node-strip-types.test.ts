import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// `npm start` runs the sources with plain Node (type stripping only), while vitest transpiles
// fully. Importing each module under plain Node catches syntax Node can't strip
// (parameter properties, enums, namespaces).
const srcDir = fileURLToPath(new URL("../src/", import.meta.url));
// main.ts starts the server on import; it is covered by the modules it imports and by `npm start`.
const modules = readdirSync(srcDir).filter((f) => f.endsWith(".ts") && f !== "main.ts");

describe("server sources load under plain Node", () => {
  it.each(modules)("%s", (file) => {
    expect(() =>
      execFileSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(srcDir + file)})`], {
        stdio: "pipe",
      }),
    ).not.toThrow();
  });
});
