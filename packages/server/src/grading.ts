// Grading a submitted batch: one gradeAnswers call, then a review per answer and its effect on the schedule.
import type { DatabaseSync } from "node:sqlite";
import type { Variant } from "@inge/shared";
import { buildContext, type LookupContext } from "./context.ts";
import type { Grade, LlmGateway, MeaningResolution } from "./llm.ts";
import { candidatesFor, recordMeaning, reschedule } from "./lexicon.ts";
import { getQuizRow, QuizRejected } from "./quiz.ts";
import { answerTransition } from "./scheduler.ts";

interface QuestionRow { id: number; entry_id: number | null; lemma: string; gloss: string; sentence: string; text: string; hint_used: number }
interface ArticleRow { id: number; title: string; variant: Variant; fields: Record<string, string> }

/** Where a missed common word's article sentence is, as the meaning step and its occurrence need it. */
function locate(article: ArticleRow, lemma: string, sentence: string): { field: string; offset: number; ctx: LookupContext } {
  const found = Object.entries(article.fields).find(([, text]) => text.includes(sentence));
  // Only possible if the article was re-captured with changed text after the question was written.
  if (!found) {
    return { field: Object.keys(article.fields)[0], offset: 0, ctx: { title: article.title, paragraph: sentence, markedSentence: sentence } };
  }
  const [field, text] = found;
  const start = text.indexOf(sentence);
  // The sentence usually has an inflected form; mark the word only where the lemma itself appears.
  const literal = lemma.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const at = sentence.search(new RegExp(`(?<!\\p{L})${literal}(?!\\p{L})`, "u"));
  const offset = start + Math.max(0, at);
  const markedSentence = at < 0 ? sentence : `${sentence.slice(0, at)}«${lemma}»${sentence.slice(at + lemma.length)}`;
  const { paragraph } = buildContext(article.title, text, offset, "");
  return { field, offset, ctx: { title: article.title, paragraph, markedSentence } };
}

/** An empty answer is a miss, whatever the model says. */
function enforceEmpty(grade: Grade, answer: string): Grade {
  if (answer.trim() !== "") return grade;
  const feedback = grade.verdict === "miss" ? grade.feedback : "No answer given.";
  return { ...grade, verdict: "miss", missReason: "target_missing", issues: [], feedback };
}

/**
 * Grades the answers to the latest batch (question id -> answer). All LLM calls happen before anything
 * is written, so a failure records nothing and the batch can be submitted again.
 */
export async function submitAnswers(
  db: DatabaseSync, llm: LlmGateway, now: Date, quizId: string, answers: Record<string, string>,
): Promise<void> {
  const quiz = getQuizRow(db, quizId);
  const questions = db.prepare(
    "SELECT id, entry_id, lemma, gloss, sentence, text, hint_used FROM quiz_question WHERE quiz_id = ? AND batch = ? ORDER BY id",
  ).all(quizId, quiz.batch) as unknown as QuestionRow[];
  const ids = Object.keys(answers);
  if (questions.length === 0 || ids.length !== questions.length || !questions.every((q) => ids.includes(String(q.id))))
    throw new QuizRejected(409, "these are not the current questions; reload the page");
  if (db.prepare("SELECT 1 FROM review WHERE question_id = ?").get(questions[0].id))
    throw new QuizRejected(409, "these questions are already graded; reload the page");

  const row = db.prepare("SELECT id, title, variant, fields FROM article WHERE id = ?").get(quiz.article_id) as
    { id: number; title: string; variant: Variant; fields: string };
  const article: ArticleRow = { ...row, fields: JSON.parse(row.fields) };
  const grades = (await llm.gradeAnswers({
    title: article.title, text: Object.values(article.fields).join("\n"), variant: article.variant,
    answers: questions.map((q) => ({ questionId: q.id, question: q.text, lemma: q.lemma, gloss: q.gloss, answer: answers[q.id] })),
  })).map((g, i) => enforceEmpty(g, answers[questions[i].id]));

  // A missed common word goes through the same meaning step as a lookup: existing entry, or a new one.
  const missed = new Map<number, { meaning: MeaningResolution; place: ReturnType<typeof locate> }>();
  for (const [i, q] of questions.entries()) {
    if (q.entry_id !== null || grades[i].verdict !== "miss") continue;
    const place = locate(article, q.lemma, q.sentence);
    const meaning = await llm.resolveMeaning(place.ctx, q.lemma, q.lemma, article.variant, candidatesFor(db, q.lemma));
    missed.set(q.id, { meaning, place });
  }

  const at = now.toISOString();
  const insert = db.prepare(
    "INSERT INTO review (question_id, entry_id, answer, verdict, miss_reason, issues, feedback, hint_used, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  db.exec("BEGIN");
  try {
    for (const [i, q] of questions.entries()) {
      const g = grades[i];
      const outcome = g.verdict === "miss" ? "miss" : q.hint_used ? "correct-with-hint" : "correct";
      let entryId = q.entry_id;
      if (entryId !== null) {
        const { interval_days } = db.prepare("SELECT interval_days FROM entry WHERE id = ?").get(entryId) as { interval_days: number };
        reschedule(db, entryId, answerTransition(now, interval_days, outcome));
      } else if (missed.has(q.id)) {
        const { meaning, place } = missed.get(q.id)!;
        // A miss gives the same schedule whatever the interval was, so a new entry needs none.
        entryId = recordMeaning(db, meaning, q.lemma, answerTransition(now, 0, "miss"),
          { articleId: article.id, field: place.field, offset: place.offset, sentence: place.ctx.markedSentence, source: "missed_target" }, at);
      }
      insert.run(q.id, entryId, answers[q.id], g.verdict, g.missReason, JSON.stringify(g.issues), g.feedback, q.hint_used, at);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
