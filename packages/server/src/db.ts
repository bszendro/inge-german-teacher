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
    -- One row per lookup: what it touched and the entry's schedule before it, so it can be undone.
    -- prev_* are NULL when the lookup created the entry; occurrence_id is NULL for a repeat click.
    CREATE TABLE IF NOT EXISTS lookup (
      id INTEGER PRIMARY KEY,
      entry_id INTEGER NOT NULL,
      occurrence_id INTEGER,
      prev_state TEXT,
      prev_interval_days INTEGER,
      prev_due_at TEXT,
      next_state TEXT,
      next_interval_days INTEGER,
      next_due_at TEXT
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
