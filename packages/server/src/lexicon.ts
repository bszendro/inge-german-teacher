// Reading and writing lexicon entries, for lookups and quiz answers alike.
import type { DatabaseSync } from "node:sqlite";
import type { Candidate, MeaningResolution } from "./llm.ts";
import type { Schedule } from "./scheduler.ts";

export function candidatesFor(db: DatabaseSync, lemma: string): Candidate[] {
  const rows = db.prepare("SELECT id, gloss, content IS NOT NULL AS has_content FROM entry WHERE lemma = ? ORDER BY id").all(lemma) as Array<{ id: number; gloss: string; has_content: number }>;
  const latest = db.prepare("SELECT sentence FROM occurrence WHERE entry_id = ? ORDER BY id DESC LIMIT 1");
  return rows.map((r) => ({
    entryId: r.id,
    gloss: r.gloss,
    hasContent: r.has_content === 1,
    sentence: (latest.get(r.id) as { sentence: string } | undefined)?.sentence ?? "",
  }));
}

export function reschedule(db: DatabaseSync, entryId: number, sched: Schedule): void {
  db.prepare("UPDATE entry SET state = ?, interval_days = ?, due_at = ? WHERE id = ?")
    .run(sched.state, sched.intervalDays, sched.dueAt, entryId);
}

export interface NewOccurrence { articleId: number; field: string; offset: number; sentence: string; source: "lookup" | "missed_target" }

/**
 * Applies a resolved meaning to the lexicon (the existing entry, or a new one) with its schedule and
 * this occurrence. The caller owns the transaction. Returns the entry id.
 */
export function recordMeaning(
  db: DatabaseSync, meaning: MeaningResolution, lemma: string, sched: Schedule,
  occurrence: NewOccurrence,
  at: string,
): number {
  let entryId: number;
  if (meaning.entryId === null) {
    entryId = Number(db.prepare(
      "INSERT INTO entry (lemma, gloss, state, interval_days, due_at, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(lemma, meaning.gloss, sched.state, sched.intervalDays, sched.dueAt, at, JSON.stringify(meaning.content)).lastInsertRowid);
  } else {
    entryId = meaning.entryId;
    if (meaning.content) db.prepare("UPDATE entry SET content = ? WHERE id = ?").run(JSON.stringify(meaning.content), entryId);
    reschedule(db, entryId, sched);
  }
  const o = occurrence;
  db.prepare(
    "INSERT INTO occurrence (entry_id, article_id, field, offset, sentence, at, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(entryId, o.articleId, o.field, o.offset, o.sentence, at, o.source);
  return entryId;
}
