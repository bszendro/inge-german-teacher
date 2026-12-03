// The lookup pipeline: validate the word, build context, find the lemma, resolve the meaning,
// record the occurrence and apply the scheduler's lookup transition.
import type { DatabaseSync } from "node:sqlite";
import type { EntryContent, LookupRequest, LookupResponse, Variant } from "@inge/shared";
import { buildContext } from "./context.ts";
import { candidatesFor, HAS_CONTENT, recordMeaning, reschedule } from "./lexicon.ts";
import type { LlmGateway } from "./llm.ts";
import { lookupTransition } from "./scheduler.ts";

export class LookupRejected extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

interface ArticleRow { id: number; title: string; variant: Variant; fields: string }

export async function lookup(db: DatabaseSync, llm: LlmGateway, now: Date, req: LookupRequest): Promise<LookupResponse> {
  const article = db.prepare("SELECT id, title, variant, fields FROM article WHERE url = ?").get(req.url) as ArticleRow | undefined;
  if (!article) throw new LookupRejected(404, "article not captured");
  const text = (JSON.parse(article.fields) as Record<string, string>)[req.field];
  if (text === undefined) throw new LookupRejected(400, "unknown field");
  if (!req.word || !text.startsWith(req.word, req.offset))
    throw new LookupRejected(409, "word does not match the stored article text");

  const sched = lookupTransition(now);
  const ctx = buildContext(article.title, text, req.offset, req.word);

  // Same word at the same offset in the same article: answer from the stored result, no LLM, no new occurrence.
  // If that entry's content is missing, it is generated again for that same entry.
  const prior = db.prepare(
    `SELECT e.id, e.lemma, e.gloss, e.content, ${HAS_CONTENT} AS has_content FROM occurrence o JOIN entry e ON e.id = o.entry_id
     WHERE o.article_id = ? AND o.field = ? AND o.offset = ? AND o.sentence = ? AND o.source = 'lookup'
     ORDER BY has_content DESC, o.id LIMIT 1`,
  ).get(article.id, req.field, req.offset, ctx.markedSentence) as
    { id: number; lemma: string; gloss: string; content: string | null; has_content: number } | undefined;
  if (prior?.has_content) {
    reschedule(db, prior.id, sched);
    return { entryId: prior.id, lemma: prior.lemma, gloss: prior.gloss, content: JSON.parse(prior.content!) as EntryContent };
  }

  const lemma = prior?.lemma ?? await llm.findLemma(ctx, req.word, article.variant);
  // A repeat click already has its entry: it is the only candidate, whatever the model answers.
  const candidates = prior
    ? [{ entryId: prior.id, gloss: prior.gloss, sentence: ctx.markedSentence, hasContent: false }]
    : candidatesFor(db, lemma);
  const resolved = await llm.resolveMeaning(ctx, req.word, lemma, article.variant, candidates);
  const meaning = prior ? { ...resolved, entryId: prior.id } : resolved;

  const gloss = meaning.entryId === null ? meaning.gloss : candidates.find((c) => c.entryId === meaning.entryId)!.gloss;
  let entryId: number;
  let content: EntryContent;
  db.exec("BEGIN");
  try {
    const occurrence = prior ? null : { articleId: article.id, field: req.field, offset: req.offset, sentence: ctx.markedSentence, source: "lookup" as const };
    entryId = recordMeaning(db, meaning, lemma, sched, occurrence, now.toISOString());
    content = JSON.parse((db.prepare("SELECT content FROM entry WHERE id = ?").get(entryId) as { content: string }).content);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { entryId, lemma, gloss, content };
}
