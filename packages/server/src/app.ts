import { Hono } from "hono";
import { timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { TOKEN_HEADER, type CaptureRequest, type CaptureResponse, type LookupRequest } from "@inge/shared";
import { migrate, upsertArticle } from "./db.ts";
import { LlmError, type LlmGateway } from "./llm.ts";
import { lookup, LookupRejected, undoLookup } from "./lookup.ts";

export interface AppOptions { db: DatabaseSync; token: string; llm: LlmGateway; now?: () => Date }

function parseLookup(body: unknown): LookupRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.url !== "string" || typeof b.field !== "string" || typeof b.word !== "string") return null;
  if (typeof b.offset !== "number" || !Number.isInteger(b.offset) || b.offset < 0) return null;
  return { url: b.url, field: b.field, offset: b.offset, word: b.word };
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

export function createApp({ db, token, llm, now = () => new Date() }: AppOptions) {
  migrate(db);
  const app = new Hono();

  // Every extension-facing endpoint lives under this guard.
  app.use("*", async (c, next) => {
    if (!tokenMatches(c.req.header(TOKEN_HEADER), token)) return c.json({ error: "unauthorized" }, 401);
    await next();
  });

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

  app.post("/lookup/undo", async (c) => {
    const body = await c.req.json().catch(() => null) as { lookupId?: unknown } | null;
    const id = body?.lookupId;
    if (typeof id !== "number" || !Number.isInteger(id)) return c.json({ error: "invalid undo request" }, 400);
    try {
      undoLookup(db, id);
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof LookupRejected) return c.json({ error: e.message }, e.status);
      console.warn("[inge] undo failed:", (e as Error).message);
      return c.json({ error: "undo failed" }, 500);
    }
  });

  return app;
}
