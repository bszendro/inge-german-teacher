import type { DatabaseSync } from "node:sqlite";
import type { CaptureRequest, CaptureResponse } from "@inge/shared";

export function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS article (
      id INTEGER PRIMARY KEY,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      variant TEXT NOT NULL CHECK (variant IN ('DE','CH')),
      fields TEXT NOT NULL,
      captured_at TEXT NOT NULL
    )`);
}

/** The same URL is always the same article; its text is replaced only if it changed. */
export function upsertArticle(db: DatabaseSync, req: CaptureRequest): CaptureResponse {
  const fields = JSON.stringify(req.fields);
  const now = new Date().toISOString();
  const existing = db.prepare("SELECT id, fields FROM article WHERE url = ?").get(req.url) as
    | { id: number; fields: string }
    | undefined;
  if (!existing) {
    const r = db
      .prepare("INSERT INTO article (url, title, variant, fields, captured_at) VALUES (?, ?, ?, ?, ?)")
      .run(req.url, req.title, req.variant, fields, now);
    return { articleId: Number(r.lastInsertRowid), status: "created" };
  }
  if (existing.fields === fields) return { articleId: existing.id, status: "unchanged" };
  db.prepare("UPDATE article SET title = ?, variant = ?, fields = ?, captured_at = ? WHERE id = ?").run(
    req.title, req.variant, fields, now, existing.id);
  return { articleId: existing.id, status: "updated" };
}
