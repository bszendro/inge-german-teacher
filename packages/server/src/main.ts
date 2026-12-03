import { serve } from "@hono/node-server";
import { DatabaseSync } from "node:sqlite";
import { join, resolve } from "node:path";
import { DEFAULT_PORT } from "@inge/shared";
import { createApp } from "./app.ts";
import { gatewayFromEnv } from "./llm.ts";
import { loadOrCreateToken } from "./token.ts";

const dataDir = resolve(process.env.INGE_DATA_DIR ?? "data");
const port = Number(process.env.INGE_PORT ?? DEFAULT_PORT);
const { token, created } = loadOrCreateToken(dataDir);
const db = new DatabaseSync(join(dataDir, "inge.db"));

serve({ fetch: createApp({ db, token, llm: gatewayFromEnv(), apiKeySet: Boolean(process.env.ANTHROPIC_API_KEY), origin: `http://127.0.0.1:${port}` }).fetch, hostname: "127.0.0.1", port }, (info) => {
  console.log(`Inge server listening on http://127.0.0.1:${info.port}`);
  console.log(`Token (${created ? "newly generated" : "stored in " + join(dataDir, "token")}): ${token}`);
});
