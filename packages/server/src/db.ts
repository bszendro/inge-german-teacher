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
    );
    CREATE TABLE IF NOT EXISTS entry (
      id INTEGER PRIMARY KEY,
      lemma TEXT NOT NULL,
      gloss TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('learning','known')),
      interval_days INTEGER NOT NULL,
      due_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      content TEXT
    );
    CREATE INDEX IF NOT EXISTS entry_lemma ON entry (lemma);
    CREATE TABLE IF NOT EXISTS occurrence (
      id INTEGER PRIMARY KEY,
      entry_id INTEGER NOT NULL REFERENCES entry (id),
      article_id INTEGER NOT NULL REFERENCES article (id),
      field TEXT NOT NULL,
      offset INTEGER NOT NULL,
      sentence TEXT NOT NULL,
      at TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('lookup'))
    );
    CREATE TABLE IF NOT EXISTS quiz (
      id TEXT PRIMARY KEY,
      article_id INTEGER NOT NULL REFERENCES article (id),
      created_at TEXT NOT NULL,
      finished_at TEXT,
      -- how many questions the latest batch fell short of
      last_missing INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS quiz_question (
      id INTEGER PRIMARY KEY,
      quiz_id TEXT NOT NULL REFERENCES quiz (id),
      -- null for a common word that is not in the lexicon
      entry_id INTEGER REFERENCES entry (id),
      lemma TEXT NOT NULL,
      gloss TEXT NOT NULL,
      sentence TEXT NOT NULL,
      text TEXT NOT NULL,
      hint_used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`);
  // Databases created before the popup content existed.
  const cols = db.prepare("PRAGMA table_info(entry)").all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === "content")) db.exec("ALTER TABLE entry ADD COLUMN content TEXT");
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
