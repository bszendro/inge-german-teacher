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
  const reschedule = (id: number) => db.prepare("UPDATE entry SET state = ?, interval_days = ?, due_at = ? WHERE id = ?")
    .run(sched.state, sched.intervalDays, sched.dueAt, id);

  // Same word at the same offset in the same article: answer from the stored result, no LLM, no new occurrence.
  const prior = db.prepare(
    `SELECT e.id, e.lemma, e.gloss, e.content FROM occurrence o JOIN entry e ON e.id = o.entry_id
     WHERE o.article_id = ? AND o.field = ? AND o.offset = ? AND o.sentence = ? AND o.source = 'lookup' AND e.content IS NOT NULL
     ORDER BY o.id LIMIT 1`,
  ).get(article.id, req.field, req.offset, ctx.markedSentence) as { id: number; lemma: string; gloss: string; content: string } | undefined;
  if (prior) {
    reschedule(prior.id);
    return { entryId: prior.id, lemma: prior.lemma, gloss: prior.gloss, content: JSON.parse(prior.content) as EntryContent };
  }

  const lemma = await llm.findLemma(ctx, req.word, article.variant);
  const candidates = candidatesFor(db, lemma);
  const meaning = await llm.resolveMeaning(ctx, req.word, lemma, article.variant, candidates);

  const at = now.toISOString();
  let entryId: number;
  let gloss: string;
  let content: EntryContent;
  db.exec("BEGIN");
  try {
    if (meaning.entryId === null) {
      content = meaning.content!;
      entryId = Number(db.prepare(
        "INSERT INTO entry (lemma, gloss, state, interval_days, due_at, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(lemma, meaning.gloss, sched.state, sched.intervalDays, sched.dueAt, at, JSON.stringify(content)).lastInsertRowid);
      gloss = meaning.gloss;
    } else {
      entryId = meaning.entryId;
      gloss = candidates.find((c) => c.entryId === entryId)!.gloss;
      if (meaning.content) db.prepare("UPDATE entry SET content = ? WHERE id = ?").run(JSON.stringify(meaning.content), entryId);
      content = JSON.parse((db.prepare("SELECT content FROM entry WHERE id = ?").get(entryId) as { content: string }).content);
      reschedule(entryId);
    }
    db.prepare(
      "INSERT INTO occurrence (entry_id, article_id, field, offset, sentence, at, source) VALUES (?, ?, ?, ?, ?, ?, 'lookup')",
    ).run(entryId, article.id, req.field, req.offset, ctx.markedSentence, at);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { entryId, lemma, gloss, content };
}
