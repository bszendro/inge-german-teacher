import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import type { LlmGateway } from "../src/llm.ts";

// The schema as it was before grading.
const OLD = `
  CREATE TABLE article (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, variant TEXT NOT NULL, fields TEXT NOT NULL, captured_at TEXT NOT NULL);
  CREATE TABLE entry (id INTEGER PRIMARY KEY, lemma TEXT NOT NULL, gloss TEXT NOT NULL, state TEXT NOT NULL, interval_days INTEGER NOT NULL, due_at TEXT NOT NULL, created_at TEXT NOT NULL, content TEXT);
  CREATE TABLE occurrence (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES entry (id), article_id INTEGER NOT NULL REFERENCES article (id), field TEXT NOT NULL, offset INTEGER NOT NULL, sentence TEXT NOT NULL, at TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('lookup')));
  CREATE TABLE quiz (id TEXT PRIMARY KEY, article_id INTEGER NOT NULL REFERENCES article (id), created_at TEXT NOT NULL, finished_at TEXT, last_missing INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE quiz_question (id INTEGER PRIMARY KEY, quiz_id TEXT NOT NULL REFERENCES quiz (id), entry_id INTEGER REFERENCES entry (id), lemma TEXT NOT NULL, gloss TEXT NOT NULL, sentence TEXT NOT NULL, text TEXT NOT NULL, hint_used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  INSERT INTO article VALUES (1, 'u', 't', 'DE', '{"article":"x"}', 'x');
  INSERT INTO entry VALUES (1, 'Hund', 'dog', 'learning', 1, 'x', 'x', NULL);
  INSERT INTO occurrence VALUES (1, 1, 1, 'article', 0, 's', 'x', 'lookup');
  INSERT INTO quiz VALUES ('q', 1, 'x', 'x', 0);
  INSERT INTO quiz_question VALUES (1, 'q', NULL, 'a', 'g', 's', 'Erste Frage?', 0, '2026-01-01');
  INSERT INTO quiz_question VALUES (2, 'q', NULL, 'b', 'g', 's', 'Zweite Frage?', 0, '2026-01-02');
`;

describe("a database from before grading", () => {
  it("keeps its data, shows only the latest batch and accepts the new occurrence source", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(OLD);
    const app = createApp({ db, token: "t", llm: {} as LlmGateway });
    const html = await (await app.request("/q/q")).text();
    expect(html).toContain("Zweite Frage?");
    expect(html).not.toContain("Erste Frage?");
    expect(db.prepare("SELECT COUNT(*) AS n FROM occurrence").get()).toEqual({ n: 1 });
    db.exec("INSERT INTO occurrence VALUES (2, 1, 1, 'article', 0, 's', 'x', 'missed_target')");
    // starting again on the upgraded database changes nothing
    createApp({ db, token: "t", llm: {} as LlmGateway });
    expect(db.prepare("SELECT COUNT(*) AS n FROM occurrence").get()).toEqual({ n: 2 });
  });
});
