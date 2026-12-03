import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { createGateway } from "../src/llm.ts";
import { TOKEN_HEADER, type CaptureRequest } from "@inge/shared";

const TOKEN = "secret";
let db: DatabaseSync;
let app: ReturnType<typeof createApp>;

const article: CaptureRequest = {
  url: "https://www.watson.ch/a",
  title: "Grüße aus Zürich",
  variant: "CH",
  fields: { article: "Die Straße ist groß." },
};

const post = (body: unknown, token: string | null = TOKEN) =>
  app.request("/capture", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { [TOKEN_HEADER]: token } : {}) },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  app = createApp({ db, token: TOKEN, llm: createGateway({ complete: async () => "{}" }, { findLemma: "m", resolveMeaning: "m", findDueEntriesInArticle: "m", writeQuestions: "m", gradeAnswers: "m" }) });
});

describe("POST /capture", () => {
  it("creates an article and returns its id", async () => {
    const res = await post(article);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ articleId: 1, status: "created" });
  });

  it("keeps the article unchanged when the same URL is captured with the same text", async () => {
    const first = await (await post(article)).json();
    const res = await post(article);
    expect(await res.json()).toEqual({ articleId: first.articleId, status: "unchanged" });
  });

  it("updates the article when the same URL is captured with changed text", async () => {
    const first = await (await post(article)).json();
    const res = await post({ ...article, fields: { article: "Neuer Text." } });
    expect(await res.json()).toEqual({ articleId: first.articleId, status: "updated" });
  });

  it("rejects a missing token", async () => {
    expect((await post(article, null)).status).toBe(401);
  });

  it("rejects a wrong token", async () => {
    expect((await post(article, "nope")).status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    expect((await post({ url: "x" })).status).toBe(400);
  });
});
