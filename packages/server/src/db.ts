import type { DatabaseSync } from "node:sqlite";
import type { CaptureRequest, CaptureResponse } from "@inge/shared";

const OCCURRENCE = `CREATE TABLE IF NOT EXISTS occurrence (
      id INTEGER PRIMARY KEY,
      entry_id INTEGER NOT NULL REFERENCES entry (id),
      article_id INTEGER NOT NULL REFERENCES article (id),
      field TEXT NOT NULL,
      offset INTEGER NOT NULL,
      sentence TEXT NOT NULL,
      at TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('lookup','missed_target'))
    )`;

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
    ${OCCURRENCE};
    CREATE TABLE IF NOT EXISTS quiz (
      id TEXT PRIMARY KEY,
      article_id INTEGER NOT NULL REFERENCES article (id),
      created_at TEXT NOT NULL,
      -- number of the latest batch of questions; the only one the page shows
      batch INTEGER NOT NULL DEFAULT 0,
      -- how many questions the latest batch fell short of
      last_missing INTEGER NOT NULL DEFAULT 0,
      -- how many due entries weren't in the article when the latest batch was written
      last_due_absent INTEGER NOT NULL DEFAULT 0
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
      created_at TEXT NOT NULL,
      batch INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS review (
      id INTEGER PRIMARY KEY,
      question_id INTEGER NOT NULL UNIQUE REFERENCES quiz_question (id),
      -- the entry whose schedule this answer moved; null for a correct common word
      entry_id INTEGER REFERENCES entry (id),
      answer TEXT NOT NULL,
      verdict TEXT NOT NULL CHECK (verdict IN ('correct','miss')),
      miss_reason TEXT,
      issues TEXT NOT NULL,
      feedback TEXT NOT NULL,
      hint_used INTEGER NOT NULL,
      at TEXT NOT NULL
    )`);
  upgrade(db);
}

/** Brings databases created by earlier versions up to the current schema. */
function upgrade(db: DatabaseSync): void {
  const has = (table: string, column: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column);

  if (!has("entry", "content")) db.exec("ALTER TABLE entry ADD COLUMN content TEXT");

  // Quizzes without numbered batches: each batch was written with its own timestamp.
  if (!has("quiz_question", "batch")) {
    db.exec(`
      BEGIN;
      ALTER TABLE quiz_question ADD COLUMN batch INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE quiz ADD COLUMN batch INTEGER NOT NULL DEFAULT 0;
      UPDATE quiz_question SET batch = (SELECT COUNT(DISTINCT q.created_at) FROM quiz_question q
        WHERE q.quiz_id = quiz_question.quiz_id AND q.created_at <= quiz_question.created_at);
      UPDATE quiz SET batch = COALESCE((SELECT MAX(batch) FROM quiz_question q WHERE q.quiz_id = quiz.id), 0);
      COMMIT`);
  }
  if (!has("quiz", "last_due_absent")) db.exec("ALTER TABLE quiz ADD COLUMN last_due_absent INTEGER NOT NULL DEFAULT 0");
  if (has("quiz", "finished_at")) db.exec("ALTER TABLE quiz DROP COLUMN finished_at");

  // SQLite can't alter a CHECK constraint, so the table is rebuilt to allow the new source.
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'occurrence'").get() as { sql: string };
  if (!sql.includes("missed_target")) {
    db.exec(`
      BEGIN;
      ALTER TABLE occurrence RENAME TO occurrence_old;
      ${OCCURRENCE};
      INSERT INTO occurrence SELECT * FROM occurrence_old;
      DROP TABLE occurrence_old;
      COMMIT`);
  }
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
