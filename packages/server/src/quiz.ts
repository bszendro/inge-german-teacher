// Quizzes: creating one, adding batches of questions, hints and the page's view of the latest batch.
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Variant } from "@inge/shared";
import { findSentence } from "./context.ts";
import type { Grade, Issue, LlmGateway, MissReason, QuestionTarget } from "./llm.ts";

export const BATCH_SIZE = 3;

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
export interface QuizView { id: string; missing: number; questions: QuizQuestion[] }

const norm = (lemma: string) => lemma.trim().toLowerCase();

/** The sentence stored with an occurrence has the looked-up word marked with «»; the quiz doesn't want the marks. */
const unmark = (s: string) => s.replace(/[«»]/g, "");

interface QuizRow { id: string; article_id: number; batch: number; last_missing: number }

export function getQuizRow(db: DatabaseSync, id: string): QuizRow {
  const row = db.prepare("SELECT id, article_id, batch, last_missing FROM quiz WHERE id = ?").get(id) as QuizRow | undefined;
  if (!row) throw new QuizRejected(404, "quiz not found");
  return row;
}

/** Writes one batch of questions: this article's entries first, common words for the remaining slots. */
async function addBatch(db: DatabaseSync, llm: LlmGateway, now: Date, quiz: QuizRow): Promise<void> {
  const article = db.prepare("SELECT title, variant, fields FROM article WHERE id = ?").get(quiz.article_id) as
    { title: string; variant: Variant; fields: string };
  const used = db.prepare("SELECT lemma, text FROM quiz_question WHERE quiz_id = ? ORDER BY id").all(quiz.id) as Array<{ lemma: string; text: string }>;

  // Entries with an occurrence in this article (any day), most recently met first, not yet used in this quiz.
  const targets = db.prepare(
    `SELECT e.id AS entryId, e.lemma, e.gloss,
            (SELECT sentence FROM occurrence o2 WHERE o2.entry_id = e.id AND o2.article_id = ? ORDER BY o2.id DESC LIMIT 1) AS sentence
     FROM entry e JOIN occurrence o ON o.entry_id = e.id
     WHERE o.article_id = ? AND e.id NOT IN (SELECT entry_id FROM quiz_question WHERE quiz_id = ? AND entry_id IS NOT NULL)
       -- a missed common word became (or matched) an entry: that was its turn as a target
       AND e.id NOT IN (SELECT r.entry_id FROM review r JOIN quiz_question q ON q.id = r.question_id WHERE q.quiz_id = ? AND r.entry_id IS NOT NULL)
     GROUP BY e.id ORDER BY MAX(o.id) DESC LIMIT ${BATCH_SIZE}`,
  ).all(quiz.article_id, quiz.article_id, quiz.id, quiz.id) as unknown as QuestionTarget[];
  for (const t of targets) t.sentence = unmark(t.sentence);
  const k = BATCH_SIZE - targets.length;

  const fields = JSON.parse(article.fields) as Record<string, string>;
  const written = await llm.writeQuestions({
    title: article.title, text: Object.values(fields).join("\n"), variant: article.variant,
    targets, k, asked: used.map((u) => u.text),
  });

  // No lexicon filter: candidates are dropped only if they repeat a target already used in this quiz,
  // or quote a sentence that isn't in the article (a miss would record it as an occurrence).
  const taken = new Set([...used.map((u) => norm(u.lemma)), ...targets.map((t) => norm(t.lemma))]);
  const picked = [];
  for (const c of written.common) {
    if (picked.length === k) break;
    const sentence = findSentence(Object.values(fields), c.sentence);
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
    db.prepare("UPDATE quiz SET batch = ?, last_missing = ? WHERE id = ?").run(batch, BATCH_SIZE - targets.length - picked.length, quiz.id);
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
    id, missing: quiz.last_missing,
    questions: rows.map((r) => ({
      id: r.id, text: r.text, hintUsed: r.hint_used === 1, gloss: r.gloss, lemma: r.lemma,
      review: r.verdict === null ? null
        : { answer: r.answer, verdict: r.verdict, missReason: r.miss_reason, issues: JSON.parse(r.issues) as Issue[], feedback: r.feedback },
    })),
  };
}
