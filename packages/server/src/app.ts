import { Hono, type Context, type MiddlewareHandler } from "hono";
import { timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_PORT, TOKEN_HEADER, type CaptureRequest, type CaptureResponse, type CreateQuizResponse, type LookupRequest, type StatusResponse } from "@inge/shared";
import { migrate, upsertArticle } from "./db.ts";
import { LlmError, type LlmGateway } from "./llm.ts";
import { lookup, LookupRejected } from "./lookup.ts";
import { submitAnswers } from "./grading.ts";
import { createQuiz, getQuiz, moreQuestions, QuizRejected, useHint } from "./quiz.ts";
import { renderQuizPage } from "./quiz-page.ts";

export interface AppOptions { db: DatabaseSync; token: string; llm: LlmGateway; now?: () => Date;
  /** Whether the server has an Anthropic API key; only reported by /status. */
  apiKeySet?: boolean;
  /** The server's own origin; state-changing quiz-page requests must come from it. */
  origin?: string }

function parseLookup(body: unknown): LookupRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.url !== "string" || typeof b.field !== "string" || typeof b.word !== "string") return null;
  if (typeof b.offset !== "number" || !Number.isInteger(b.offset) || b.offset < 0) return null;
  return { url: b.url, field: b.field, offset: b.offset, word: b.word };
}

function parseAnswers(body: unknown): Record<string, string> | null {
  const answers = (body as { answers?: unknown } | null)?.answers;
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) return null;
  if (!Object.values(answers).every((v) => typeof v === "string")) return null;
  return answers as Record<string, string>;
}

function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseCapture(body: unknown): CaptureRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.url !== "string" || !b.url) return null;
  if (typeof b.title !== "string") return null;
  if (b.variant !== "DE" && b.variant !== "CH") return null;
  if (typeof b.fields !== "object" || b.fields === null || Array.isArray(b.fields)) return null;
  const fields = b.fields as Record<string, unknown>;
  if (Object.keys(fields).length === 0) return null;
  if (!Object.values(fields).every((v) => typeof v === "string")) return null;
  return { url: b.url, title: b.title, variant: b.variant, fields: fields as Record<string, string> };
}

export function createApp({ db, token, llm, now = () => new Date(), apiKeySet = false, origin = `http://127.0.0.1:${DEFAULT_PORT}` }: AppOptions) {
  migrate(db);
  const app = new Hono();

  // Every extension-facing endpoint lives under this guard.
  const tokenGuard: MiddlewareHandler = async (c, next) => {
    if (!tokenMatches(c.req.header(TOKEN_HEADER), token)) return c.json({ error: "unauthorized" }, 401);
    await next();
  };
  for (const path of ["/status", "/capture", "/lookup", "/quiz"]) app.use(path, tokenGuard);

  // The quiz page is opened by navigation and cannot carry the token; its random id is the access
  // control. Its state-changing requests must come from the server's own origin.
  app.use("/q/*", async (c, next) => {
    if (c.req.method !== "GET" && c.req.header("origin") !== origin) return c.json({ error: "bad origin" }, 403);
    await next();
  });

  app.get("/status", (c) => c.json({ apiKeySet } satisfies StatusResponse));

  app.post("/capture", async (c) => {
    const body = parseCapture(await c.req.json().catch(() => null));
    if (!body) return c.json({ error: "invalid capture request" }, 400);
    const result: CaptureResponse = upsertArticle(db, body);
    return c.json(result);
  });

  app.post("/lookup", async (c) => {
    const body = parseLookup(await c.req.json().catch(() => null));
    if (!body) return c.json({ error: "invalid lookup request" }, 400);
    try {
      return c.json(await lookup(db, llm, now(), body));
    } catch (e) {
      if (e instanceof LookupRejected) return c.json({ error: e.message }, e.status);
      console.warn("[inge] lookup failed:", (e as Error).message);
      return c.json({ error: e instanceof LlmError ? e.message : "lookup failed" }, 502);
    }
  });

  // Creation comes from the extension (Origin chrome-extension://…), so it is guarded by the token, not the Origin.
  app.post("/quiz", async (c) => {
    const url = ((await c.req.json().catch(() => null)) as { url?: unknown } | null)?.url;
    if (typeof url !== "string" || !url) return c.json({ error: "invalid quiz request" }, 400);
    try {
      const id = await createQuiz(db, llm, now(), url);
      const res: CreateQuizResponse = { quizUrl: `${origin}/q/${id}` };
      return c.json(res);
    } catch (e) {
      return quizError(c, e);
    }
  });

  const quizError = (c: Context, e: unknown) => {
    if (e instanceof QuizRejected) return c.json({ error: e.message }, e.status);
    console.warn("[inge] quiz failed:", (e as Error).message);
    return c.json({ error: e instanceof LlmError ? e.message : "quiz failed" }, 502);
  };

  app.get("/q/:id", (c) => {
    try {
      return c.html(renderQuizPage(getQuiz(db, c.req.param("id"))));
    } catch (e) {
      return quizError(c, e);
    }
  });

  // Quizzes with an LLM request in flight; a second submit or "more" would record things twice.
  const busy = new Set<string>();
  const exclusively = async (c: Context, id: string, work: () => Promise<void>) => {
    if (busy.has(id)) return c.json({ error: "still working on the previous request" }, 409);
    busy.add(id);
    try {
      await work();
      return c.json({ ok: true });
    } catch (e) {
      return quizError(c, e);
    } finally {
      busy.delete(id);
    }
  };

  app.post("/q/:id/more", (c) => {
    const id = c.req.param("id");
    return exclusively(c, id, () => moreQuestions(db, llm, now(), id));
  });

  app.post("/q/:id/submit", async (c) => {
    const answers = parseAnswers(await c.req.json().catch(() => null));
    if (!answers) return c.json({ error: "invalid answers" }, 400);
    const id = c.req.param("id");
    return exclusively(c, id, () => submitAnswers(db, llm, now(), id, answers));
  });

  app.post("/q/:id/hint/:questionId", (c) => {
    // A hint taken while the answers are being graded would not count.
    if (busy.has(c.req.param("id"))) return c.json({ error: "still working on the previous request" }, 409);
    try {
      return c.json({ gloss: useHint(db, c.req.param("id"), Number(c.req.param("questionId"))) });
    } catch (e) {
      return quizError(c, e);
    }
  });

  return app;
}
