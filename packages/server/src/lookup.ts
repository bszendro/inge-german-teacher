// The lookup pipeline: validate the word, build context, find the lemma, resolve the meaning,
// record the occurrence and apply the scheduler's lookup transition.
import type { DatabaseSync } from "node:sqlite";
import type { EntryContent, LookupRequest, LookupResponse, Variant } from "@inge/shared";
import { buildContext } from "./context.ts";
import type { Candidate, LlmGateway } from "./llm.ts";
import { lookupTransition } from "./scheduler.ts";

export class LookupRejected extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

interface ArticleRow { id: number; title: string; variant: Variant; fields: string }

function candidatesFor(db: DatabaseSync, lemma: string): Candidate[] {
  const rows = db.prepare("SELECT id, gloss, content IS NOT NULL AS has_content FROM entry WHERE lemma = ? ORDER BY id").all(lemma) as Array<{ id: number; gloss: string; has_content: number }>;
  const latest = db.prepare("SELECT sentence FROM occurrence WHERE entry_id = ? ORDER BY id DESC LIMIT 1");
  return rows.map((r) => ({
    entryId: r.id,
    gloss: r.gloss,
    hasContent: r.has_content === 1,
    sentence: (latest.get(r.id) as { sentence: string } | undefined)?.sentence ?? "",
  }));
}

export async function lookup(db: DatabaseSync, llm: LlmGateway, now: Date, req: LookupRequest): Promise<LookupResponse> {
  const article = db.prepare("SELECT id, title, variant, fields FROM article WHERE url = ?").get(req.url) as ArticleRow | undefined;
  if (!article) throw new LookupRejected(404, "article not captured");
  const text = (JSON.parse(article.fields) as Record<string, string>)[req.field];
  if (text === undefined) throw new LookupRejected(400, "unknown field");
  if (!req.word || !text.startsWith(req.word, req.offset))
    throw new LookupRejected(409, "word does not match the stored article text");

  const sched = lookupTransition(now);
  const ctx = buildContext(article.title, text, req.offset, req.word);
  // Applies the lookup transition and records the schedule it replaced, for undo.
  const reschedule = (id: number, occurrenceId: number | null): number => {
    const prev = db.prepare("SELECT state, interval_days, due_at FROM entry WHERE id = ?").get(id) as
      { state: string; interval_days: number; due_at: string };
    db.prepare("UPDATE entry SET state = ?, interval_days = ?, due_at = ? WHERE id = ?")
      .run(sched.state, sched.intervalDays, sched.dueAt, id);
    return Number(db.prepare(
      `INSERT INTO lookup (entry_id, occurrence_id, prev_state, prev_interval_days, prev_due_at, next_state, next_interval_days, next_due_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, occurrenceId, prev.state, prev.interval_days, prev.due_at, sched.state, sched.intervalDays, sched.dueAt).lastInsertRowid);
  };

  // Same word at the same offset in the same article: answer from the stored result, no LLM, no new occurrence.
  const prior = db.prepare(
    `SELECT e.id, e.lemma, e.gloss, e.content FROM occurrence o JOIN entry e ON e.id = o.entry_id
     WHERE o.article_id = ? AND o.field = ? AND o.offset = ? AND o.sentence = ? AND o.source = 'lookup' AND e.content IS NOT NULL
     ORDER BY o.id LIMIT 1`,
  ).get(article.id, req.field, req.offset, ctx.markedSentence) as { id: number; lemma: string; gloss: string; content: string } | undefined;
  if (prior) {
    let lookupId: number;
    db.exec("BEGIN");
    try {
      lookupId = reschedule(prior.id, null);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return { lookupId, entryId: prior.id, lemma: prior.lemma, gloss: prior.gloss, content: JSON.parse(prior.content) as EntryContent };
  }

  const lemma = await llm.findLemma(ctx, req.word, article.variant);
  const candidates = candidatesFor(db, lemma);
  const meaning = await llm.resolveMeaning(ctx, req.word, lemma, article.variant, candidates);

  const at = now.toISOString();
  let entryId: number;
  let lookupId: number;
  let gloss: string;
  let content: EntryContent;
  db.exec("BEGIN");
  try {
    const created = meaning.entryId === null;
    if (created) {
      content = meaning.content!;
      entryId = Number(db.prepare(
        "INSERT INTO entry (lemma, gloss, state, interval_days, due_at, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(lemma, meaning.gloss, sched.state, sched.intervalDays, sched.dueAt, at, JSON.stringify(content)).lastInsertRowid);
      gloss = meaning.gloss;
    } else {
      entryId = meaning.entryId!;
      gloss = candidates.find((c) => c.entryId === entryId)!.gloss;
      if (meaning.content) db.prepare("UPDATE entry SET content = ? WHERE id = ?").run(JSON.stringify(meaning.content), entryId);
      content = JSON.parse((db.prepare("SELECT content FROM entry WHERE id = ?").get(entryId) as { content: string }).content);
    }
    const occurrenceId = Number(db.prepare(
      "INSERT INTO occurrence (entry_id, article_id, field, offset, sentence, at, source) VALUES (?, ?, ?, ?, ?, ?, 'lookup')",
    ).run(entryId, article.id, req.field, req.offset, ctx.markedSentence, at).lastInsertRowid);
    if (created) {
      lookupId = Number(db.prepare("INSERT INTO lookup (entry_id, occurrence_id) VALUES (?, ?)").run(entryId, occurrenceId).lastInsertRowid);
    } else {
      lookupId = reschedule(entryId, occurrenceId);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { lookupId, entryId, lemma, gloss, content };
}

/** Undoes one lookup: deletes its occurrence and restores the entry's previous schedule. */
export function undoLookup(db: DatabaseSync, lookupId: number): void {
  const row = db.prepare("SELECT * FROM lookup WHERE id = ?")
    .get(lookupId) as { entry_id: number; occurrence_id: number | null; prev_state: string | null; prev_interval_days: number; prev_due_at: string; next_state: string; next_interval_days: number; next_due_at: string } | undefined;
  if (!row) throw new LookupRejected(404, "unknown lookup");
  db.exec("BEGIN");
  try {
    if (row.occurrence_id !== null) db.prepare("DELETE FROM occurrence WHERE id = ?").run(row.occurrence_id);
    db.prepare("DELETE FROM lookup WHERE id = ?").run(lookupId);
    if (row.prev_state !== null) {
      // Only if the entry still has the schedule this lookup gave it; a later review or lookup wins.
      db.prepare("UPDATE entry SET state = ?, interval_days = ?, due_at = ? WHERE id = ? AND state = ? AND interval_days = ? AND due_at = ?")
        .run(row.prev_state, row.prev_interval_days, row.prev_due_at, row.entry_id, row.next_state, row.next_interval_days, row.next_due_at);
    } else if (!db.prepare("SELECT 1 FROM occurrence WHERE entry_id = ?").get(row.entry_id)) {
      // The lookup created the entry and nothing else refers to it.
      db.prepare("DELETE FROM lookup WHERE entry_id = ?").run(row.entry_id);
      db.prepare("DELETE FROM entry WHERE id = ?").run(row.entry_id);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
