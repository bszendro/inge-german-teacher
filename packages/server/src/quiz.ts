// Quizzes: creating one, adding batches of questions, hints and the page's view of the latest batch.
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Variant } from "@inge/shared";
import { findSentence } from "./context.ts";
import type { EntryWithSentence, Grade, Issue, LlmGateway, MissReason, QuestionTarget } from "./llm.ts";

export const BATCH_SIZE = 3;
/** At most this many due entries, the most overdue ones, are looked for in the article. */
const MAX_DUE_SENT = 300;

export class QuizRejected extends Error {
  status: 404 | 409;
  constructor(status: 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

export type QuizReview = Omit<Grade, "questionId"> & { answer: string };
export interface QuizQuestion { id: number; text: string; hintUsed: boolean; gloss: string; lemma: string; review: QuizReview | null }
/** The latest batch of a quiz. */
export interface QuizView { id: string; missing: number; dueAbsent: number; questions: QuizQuestion[] }

const norm = (lemma: string) => lemma.trim().toLowerCase();

/** The sentence stored with an occurrence has the looked-up word marked with «»; the quiz doesn't want the marks. */
const unmark = (s: string) => s.replace(/[«»]/g, "");

interface QuizRow { id: string; article_id: number; batch: number; last_missing: number; last_due_absent: number }

export function getQuizRow(db: DatabaseSync, id: string): QuizRow {
  const row = db.prepare("SELECT id, article_id, batch, last_missing, last_due_absent FROM quiz WHERE id = ?").get(id) as QuizRow | undefined;
  if (!row) throw new QuizRejected(404, "quiz not found");
  return row;
}

interface ArticleText { title: string; variant: Variant; text: string; fields: string[] }

/** Entry ids that already had their turn in the quiz; takes the quiz id twice. */
const USED_IN_QUIZ = `
  SELECT entry_id FROM quiz_question WHERE quiz_id = ? AND entry_id IS NOT NULL
  UNION
  -- a missed common word became (or matched) an entry: that was its turn as a target
  SELECT r.entry_id FROM review r JOIN quiz_question q ON q.id = r.question_id WHERE q.quiz_id = ? AND r.entry_id IS NOT NULL`;

/**
 * The due entries that appear in the article in the same meaning, most overdue first, each with the
 * article sentence where it appears; and how many due entries aren't in it, including any beyond the
 * ones looked for. An entry with an occurrence in this article is in it, even if the matching missed it.
 * Entries already used in this quiz are left out altogether.
 */
async function findDueTargets(db: DatabaseSync, llm: LlmGateway, now: Date, quiz: QuizRow, article: ArticleText) {
  const due = db.prepare(
    `SELECT e.id AS entryId, e.lemma, e.gloss,
            COALESCE((SELECT sentence FROM occurrence o WHERE o.entry_id = e.id ORDER BY o.id DESC LIMIT 1), '') AS sentence,
            EXISTS (SELECT 1 FROM occurrence o WHERE o.entry_id = e.id AND o.article_id = ?) AS met_here
     FROM entry e WHERE e.due_at <= ? AND e.id NOT IN (${USED_IN_QUIZ})
     ORDER BY e.due_at, e.id`,
  ).all(quiz.article_id, now.toISOString(), quiz.id, quiz.id) as unknown as Array<EntryWithSentence & { met_here: number }>;
  if (due.length === 0) return { targets: [], absent: 0 };

  const entries = due.slice(0, MAX_DUE_SENT)
    .map(({ entryId, lemma, gloss, sentence }) => ({ entryId, lemma, gloss, sentence: unmark(sentence) }));
  const matches = await llm.findDueEntriesInArticle({ title: article.title, text: article.text, variant: article.variant, entries });
  // A match counts only if its sentence is really in the article.
  const targets = entries.flatMap((e) => {
    for (const m of matches) {
      if (m.entryId !== e.entryId) continue;
      const sentence = findSentence(article.fields, m.sentence);
      if (sentence !== null) return [{ ...e, sentence }];
    }
    return [];
  });
  const matched = new Set(targets.map((t) => t.entryId));
  return { targets, absent: due.filter((d) => !d.met_here && !matched.has(d.entryId)).length };
}

/** Writes one batch of questions: due entries found in the article first, then this article's entries, then common words. */
async function addBatch(db: DatabaseSync, llm: LlmGateway, now: Date, quiz: QuizRow): Promise<void> {
  const row = db.prepare("SELECT title, variant, fields FROM article WHERE id = ?").get(quiz.article_id) as
    { title: string; variant: Variant; fields: string };
  const fields = Object.values(JSON.parse(row.fields) as Record<string, string>);
  const article: ArticleText = { title: row.title, variant: row.variant, text: fields.join("\n"), fields };
  const used = db.prepare("SELECT lemma, text FROM quiz_question WHERE quiz_id = ? ORDER BY id").all(quiz.id) as Array<{ lemma: string; text: string }>;

  const due = await findDueTargets(db, llm, now, quiz, article);
  // Entries with an occurrence in this article (any day), most recently met first, not yet used in this quiz.
  const met = db.prepare(
    `SELECT e.id AS entryId, e.lemma, e.gloss,
            (SELECT sentence FROM occurrence o2 WHERE o2.entry_id = e.id AND o2.article_id = ? ORDER BY o2.id DESC LIMIT 1) AS sentence
     FROM entry e JOIN occurrence o ON o.entry_id = e.id
     WHERE o.article_id = ? AND e.id NOT IN (${USED_IN_QUIZ})
     GROUP BY e.id ORDER BY MAX(o.id) DESC LIMIT ${BATCH_SIZE}`,
  ).all(quiz.article_id, quiz.article_id, quiz.id, quiz.id) as unknown as QuestionTarget[];
  for (const t of met) t.sentence = unmark(t.sentence);
  const dueTargetIds = new Set(due.targets.map((t) => t.entryId));
  const targets = [...due.targets, ...met.filter((t) => !dueTargetIds.has(t.entryId))].slice(0, BATCH_SIZE);
  const k = BATCH_SIZE - targets.length;

  const written = await llm.writeQuestions({
    title: article.title, text: article.text, variant: article.variant,
    targets, k, asked: used.map((u) => u.text),
  });

  // No lexicon filter: candidates are dropped only if they repeat a target already used in this quiz,
  // or quote a sentence that isn't in the article (a miss would record it as an occurrence).
  const taken = new Set([...used.map((u) => norm(u.lemma)), ...targets.map((t) => norm(t.lemma))]);
  const picked = [];
  for (const c of written.common) {
    if (picked.length === k) break;
    const sentence = findSentence(fields, c.sentence);
    if (sentence === null || taken.has(norm(c.lemma))) continue;
    taken.add(norm(c.lemma));
    picked.push({ ...c, sentence });
  }

  const at = now.toISOString();
  const insert = db.prepare("INSERT INTO quiz_question (quiz_id, entry_id, lemma, gloss, sentence, text, created_at, batch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const batch = quiz.batch + 1;
  db.exec("BEGIN");
  try {
    for (const t of targets) {
      insert.run(quiz.id, t.entryId, t.lemma, t.gloss, t.sentence, written.forTargets.find((f) => f.entryId === t.entryId)!.question, at, batch);
    }
    for (const c of picked) insert.run(quiz.id, null, c.lemma, c.gloss, c.sentence, c.question, at, batch);
    db.prepare("UPDATE quiz SET batch = ?, last_missing = ?, last_due_absent = ? WHERE id = ?")
      .run(batch, BATCH_SIZE - targets.length - picked.length, due.absent, quiz.id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Creates a quiz for a captured article with its first batch; nothing is recorded if the LLM fails. */
export async function createQuiz(db: DatabaseSync, llm: LlmGateway, now: Date, url: string): Promise<string> {
  const article = db.prepare("SELECT id FROM article WHERE url = ?").get(url) as { id: number } | undefined;
  if (!article) throw new QuizRejected(404, "article not captured");
  const id = randomBytes(16).toString("hex");
  db.prepare("INSERT INTO quiz (id, article_id, created_at) VALUES (?, ?, ?)").run(id, article.id, now.toISOString());
  try {
    await addBatch(db, llm, now, getQuizRow(db, id));
  } catch (e) {
    db.prepare("DELETE FROM quiz WHERE id = ?").run(id);
    throw e;
  }
  return id;
}

export const hasUngraded = (quiz: QuizView): boolean => quiz.questions.some((q) => !q.review);

export async function moreQuestions(db: DatabaseSync, llm: LlmGateway, now: Date, id: string): Promise<void> {
  const quiz = getQuizRow(db, id);
  if (hasUngraded(getQuiz(db, id))) throw new QuizRejected(409, "answer the current questions first");
  await addBatch(db, llm, now, quiz);
}

/** Records that the hint was used and returns the gloss. */
export function useHint(db: DatabaseSync, id: string, questionId: number): string {
  const q = db.prepare(
    "SELECT q.gloss, r.id AS review FROM quiz_question q LEFT JOIN review r ON r.question_id = q.id WHERE q.id = ? AND q.quiz_id = ?",
  ).get(questionId, id) as { gloss: string; review: number | null } | undefined;
  if (!q) throw new QuizRejected(404, "question not found");
  if (q.review !== null) throw new QuizRejected(409, "this answer is already graded");
  db.prepare("UPDATE quiz_question SET hint_used = 1 WHERE id = ?").run(questionId);
  return q.gloss;
}

export function getQuiz(db: DatabaseSync, id: string): QuizView {
  const quiz = getQuizRow(db, id);
  const rows = db.prepare(
    `SELECT q.id, q.text, q.hint_used, q.gloss, q.lemma, r.answer, r.verdict, r.miss_reason, r.issues, r.feedback
     FROM quiz_question q LEFT JOIN review r ON r.question_id = q.id
     WHERE q.quiz_id = ? AND q.batch = ? ORDER BY q.id`,
  ).all(id, quiz.batch) as Array<{
    id: number; text: string; hint_used: number; gloss: string; lemma: string;
    answer: string; verdict: QuizReview["verdict"] | null; miss_reason: MissReason | null; issues: string; feedback: string;
  }>;
  return {
    id, missing: quiz.last_missing, dueAbsent: quiz.last_due_absent,
    questions: rows.map((r) => ({
      id: r.id, text: r.text, hintUsed: r.hint_used === 1, gloss: r.gloss, lemma: r.lemma,
      review: r.verdict === null ? null
        : { answer: r.answer, verdict: r.verdict, missReason: r.miss_reason, issues: JSON.parse(r.issues) as Issue[], feedback: r.feedback },
    })),
  };
}
