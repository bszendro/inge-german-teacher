import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { TOKEN_HEADER } from "@inge/shared";
import { createApp } from "../src/app.ts";
import { gatewayFromEnv } from "../src/llm.ts";

const app = (apiKeySet: boolean) =>
  createApp({ db: new DatabaseSync(":memory:"), token: "secret", llm: gatewayFromEnv({}), apiKeySet });
const get = (a: ReturnType<typeof app>, token?: string) =>
  a.request("/status", { headers: token ? { [TOKEN_HEADER]: token } : {} });

describe("GET /status", () => {
  it.each([true, false])("reports whether the API key is set: %s", async (apiKeySet) => {
    const res = await get(app(apiKeySet), "secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ apiKeySet });
  });

  it("is behind the token guard", async () => {
    expect((await get(app(true))).status).toBe(401);
    expect((await get(app(true), "nope")).status).toBe(401);
  });
});
