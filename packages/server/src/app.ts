import { Hono } from "hono";
import { timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { TOKEN_HEADER, type CaptureRequest, type CaptureResponse } from "@inge/shared";
import { migrate, upsertArticle } from "./db.ts";

export interface AppOptions { db: DatabaseSync; token: string }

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

export function createApp({ db, token }: AppOptions) {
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

  return app;
}
