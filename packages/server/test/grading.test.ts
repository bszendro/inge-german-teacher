import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { createGateway, type LlmRequest } from "../src/llm.ts";
import { TOKEN_HEADER } from "@inge/shared";

const ORIGIN = "http://127.0.0.1:8787";
const URL1 = "https://www.watson.ch/a";
const TEXT = "Der Riegel klemmt. Er isst einen Apfel. Der Hund bellt laut.";
const CONTENT = {
  version: 2,
  grammar: { article: "der", plural: "Hunde", separablePrefix: null },
  variant: "common", otherVariant: null,
  thisMeaning: { english: "dog", hungarian: "kutya", examples: ["Ein Hund.", "Der Hund bellt."] },
  otherMeanings: [],
};

let db: DatabaseSync;
let app: ReturnType<typeof createApp>;
let replies: string[];
let calls: LlmRequest[];
let clock: Date;

const rows = (sql: string) => db.prepare(sql).all() as Array<Record<string, any>>;
const reply = (v: unknown) => replies.push(JSON.stringify(v));
const postToken = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", [TOKEN_HEADER]: "t" }, body: JSON.stringify(body) });
const fromPage = (path: string, body: unknown = {}, origin: string | null = ORIGIN) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...(origin === null ? {} : { origin }) }, body: JSON.stringify(body) });
const page = async (path: string) => (await app.request(path)).text();

/** An entry looked up in the article, with the given schedule. */
const entry = (lemma: string, gloss: string, intervalDays = 1, articleId = 1) => {
  const id = Number(db.prepare("INSERT INTO entry (lemma, gloss, state, interval_days, due_at, created_at, content) VALUES (?, ?, ?, ?, 'x', 'x', ?)")
    .run(lemma, gloss, intervalDays > 21 ? "known" : "learning", intervalDays, JSON.stringify(CONTENT)).lastInsertRowid);
  db.prepare("INSERT INTO occurrence (entry_id, article_id, field, offset, sentence, at, source) VALUES (?, ?, 'article', 0, ?, 'x', 'lookup')")
    .run(id, articleId, `Satz mit «${lemma}».`);
  return id;
};
const common = (lemma: string, sentence = "Der Hund bellt laut.") => ({ question: `Frage zu ${lemma}?`, lemma, gloss: `gloss of ${lemma}`, sentence });

/** Starts a quiz whose first batch asks about the given entries, then the given common words. */
async function startQuiz(entryIds: number[], commons: unknown[] = []) {
  reply({ targetQuestions: entryIds.map((entryId) => ({ entryId, question: `Frage ${entryId}?` })), common: commons });
  const res = await postToken("/quiz", { url: URL1 });
  expect(res.status).toBe(200);
  return new URL(((await res.json()) as any).quizUrl).pathname;
}
const questionIds = () => rows("SELECT id FROM quiz_question ORDER BY id").map((r) => r.id as number);

const ok = (questionId: number) => ({ questionId, verdict: "correct", missReason: null, issues: [], feedback: `Good ${questionId}.` });
const miss = (questionId: number, missReason = "wrong_meaning") => ({ questionId, verdict: "miss", missReason, issues: [], feedback: `No ${questionId}.` });
const graded = (...results: unknown[]) => reply({ results });
const submit = (path: string, answers: Record<number, string>, origin: string | null = ORIGIN) => fromPage(`${path}/submit`, { answers }, origin);
const answerAll = (ids: number[], text = "Meine Antwort.") => Object.fromEntries(ids.map((id) => [id, text]));

beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  replies = [];
  calls = [];
  clock = new Date("2026-03-10T08:00:00.000Z");
  const llm = createGateway(
    { complete: async (r) => { calls.push(r); const x = replies.shift(); if (x === undefined) throw new Error("no scripted reply"); return x; } },
    { findLemma: "h", resolveMeaning: "resolve-x", findDueEntriesInArticle: "sonnet-x", writeQuestions: "sonnet-x", gradeAnswers: "grade-x" },
  );
  app = createApp({ db, token: "t", llm, origin: ORIGIN, now: () => clock });
  await postToken("/capture", { url: URL1, title: "Titel", variant: "CH", fields: { article: TEXT } });
});

const schedule = (id: number) => rows(`SELECT state, interval_days, due_at FROM entry WHERE id = ${id}`)[0];

describe("entry targets", () => {
  it("correct moves to the next interval step", async () => {
    const id = entry("Riegel", "bolt", 16);
    const path = await startQuiz([id]);
    const [q] = questionIds();
    graded(ok(q));
    expect((await submit(path, { [q]: "Der Riegel klemmt." })).status).toBe(200);
    expect(schedule(id)).toEqual({ state: "known", interval_days: 35, due_at: "2026-04-14T08:00:00.000Z" });
  });

  it("correct after the hint keeps the interval, due today + that interval", async () => {
    const id = entry("Riegel", "bolt", 7);
    const path = await startQuiz([id]);
    const [q] = questionIds();
    await fromPage(`${path}/hint/${q}`);
    graded(ok(q));
    await submit(path, { [q]: "Der Riegel klemmt." });
    expect(schedule(id)).toEqual({ state: "learning", interval_days: 7, due_at: "2026-03-17T08:00:00.000Z" });
    expect(rows("SELECT hint_used FROM review")).toEqual([{ hint_used: 1 }]);
  });

  it("a miss goes back to 1 day, learning", async () => {
    const id = entry("Riegel", "bolt", 35);
    const path = await startQuiz([id]);
    const [q] = questionIds();
    graded(miss(q));
    await submit(path, { [q]: "Falsch." });
    expect(schedule(id)).toEqual({ state: "learning", interval_days: 1, due_at: "2026-03-11T08:00:00.000Z" });
  });
});

describe("common-word targets", () => {
  it("a miss with no matching entry creates a learning entry with the article sentence as occurrence", async () => {
    const path = await startQuiz([], [common("Hund", "Der Hund bellt laut.")]);
    const [q] = questionIds();
    graded(miss(q));
    reply({ entryId: null, gloss: "dog", content: CONTENT });
    expect((await submit(path, { [q]: "Das Tier bellt." })).status).toBe(200);
    expect(calls.map((c) => c.model)).toEqual(["sonnet-x", "grade-x", "resolve-x"]);
    expect(calls[2].user).toContain("Der «Hund» bellt laut.");
    expect(rows("SELECT lemma, gloss, state, interval_days, due_at FROM entry")).toEqual([
      { lemma: "Hund", gloss: "dog", state: "learning", interval_days: 1, due_at: "2026-03-11T08:00:00.000Z" },
    ]);
    expect(rows("SELECT article_id, field, offset, sentence, source FROM occurrence")).toEqual([
      { article_id: 1, field: "article", offset: TEXT.indexOf("Hund"), sentence: "Der «Hund» bellt laut.", source: "missed_target" },
    ]);
  });

  it("a miss that matches an existing entry counts on that entry, without a duplicate", async () => {
    await postToken("/capture", { url: "https://www.watson.ch/b", title: "B", variant: "CH", fields: { article: "Anderes." } });
    const id = entry("Hund", "dog", 35, 2);
    const path = await startQuiz([], [common("Hund", "Der Hund bellt laut.")]);
    const [q] = questionIds();
    graded(miss(q));
    reply({ entryId: id, gloss: "dog", content: null });
    await submit(path, { [q]: "Das Tier bellt." });
    expect(rows("SELECT id FROM entry")).toHaveLength(1);
    expect(schedule(id)).toEqual({ state: "learning", interval_days: 1, due_at: "2026-03-11T08:00:00.000Z" });
    expect(rows("SELECT source FROM occurrence ORDER BY id").map((r) => r.source)).toEqual(["lookup", "missed_target"]);
  });

  it("the entry made by a miss is not reused as a target later in the same quiz", async () => {
    const path = await startQuiz([], [common("Hund", "Der Hund bellt laut.")]);
    const [q] = questionIds();
    graded(miss(q));
    reply({ entryId: null, gloss: "dog", content: CONTENT });
    await submit(path, { [q]: "" });
    reply({ targetQuestions: [], common: [] });
    expect((await fromPage(`${path}/more`)).status).toBe(200);
    expect(calls.at(-1)!.user).toContain("k = 3");
  });

  it("keeps the whole article sentence, even one with a period inside it", async () => {
    const sentence = "Am 3. März bellt der Hund.";
    await postToken("/capture", { url: URL1, title: "Titel", variant: "CH", fields: { article: `${TEXT} ${sentence}` } });
    const path = await startQuiz([], [common("Hund", sentence)]);
    const [q] = questionIds();
    graded(miss(q));
    reply({ entryId: null, gloss: "dog", content: CONTENT });
    await submit(path, answerAll([q]));
    expect(rows("SELECT sentence FROM occurrence")).toEqual([{ sentence: "Am 3. März bellt der «Hund»." }]);
  });

  it("a correct answer changes nothing in the lexicon, even if the word is an existing entry", async () => {
    await postToken("/capture", { url: "https://www.watson.ch/b", title: "B", variant: "CH", fields: { article: "Anderes." } });
    entry("Hund", "dog", 7, 2);
    const before = [rows("SELECT * FROM entry"), rows("SELECT * FROM occurrence")];
    const path = await startQuiz([], [common("Hund", "Der Hund bellt laut.")]);
    const [q] = questionIds();
    graded(ok(q));
    await submit(path, { [q]: "Der Hund bellt." });
    expect([rows("SELECT * FROM entry"), rows("SELECT * FROM occurrence")]).toEqual(before);
    expect(calls).toHaveLength(2);
  });
});

describe("hints once answers are in", () => {
  it("are refused after grading, so the page keeps matching the review", async () => {
    const path = await startQuiz([], [common("Hund")]);
    const [q] = questionIds();
    graded(ok(q));
    await submit(path, answerAll([q]));
    const before = await page(path);
    expect((await fromPage(`${path}/hint/${q}`)).status).toBe(409);
    expect(await page(path)).toBe(before);
  });
});

describe("grading", () => {
  it("makes one call for the whole batch and stores a review for every answer", async () => {
    const id = entry("Riegel", "bolt");
    const path = await startQuiz([id], [common("Hund"), common("Apfel")]);
    const [a, b, c] = questionIds();
    const issues = [1, 2, 3].map((n) => ({ error: `err${n}`, correction: `fix${n}` }));
    graded({ ...ok(a), issues }, ok(b), ok(c));
    await submit(path, { [a]: "Antwort eins.", [b]: "Antwort zwei.", [c]: "Antwort drei." });
    expect(calls.filter((x) => x.model === "grade-x")).toHaveLength(1);
    const sent = calls[1].user;
    for (const s of [TEXT, "Riegel", "bolt", "Hund", "Apfel", `Frage ${id}?`, "Antwort eins.", "Antwort drei."]) expect(sent).toContain(s);
    expect(calls[1].system).toContain("Swiss");
    const reviews = rows("SELECT question_id, answer, verdict, miss_reason, issues, feedback, hint_used, at FROM review ORDER BY question_id");
    expect(reviews).toHaveLength(3);
    expect(reviews[0]).toEqual({
      question_id: a, answer: "Antwort eins.", verdict: "correct", miss_reason: null, issues: JSON.stringify(issues.slice(0, 2)),
      feedback: `Good ${a}.`, hint_used: 0, at: "2026-03-10T08:00:00.000Z",
    });
  });

  it("counts an empty answer as a miss, whatever the model says", async () => {
    const id = entry("Riegel", "bolt", 16);
    const path = await startQuiz([id]);
    const [q] = questionIds();
    graded(ok(q));
    await submit(path, { [q]: "  " });
    expect(rows("SELECT verdict, miss_reason FROM review")).toEqual([{ verdict: "miss", miss_reason: "target_missing" }]);
    expect(schedule(id).interval_days).toBe(1);
  });

  it("records nothing after a twice-invalid reply (a missing verdict), and can be retried", async () => {
    const id = entry("Riegel", "bolt", 7);
    const path = await startQuiz([id], [common("Hund")]);
    const [a, b] = questionIds();
    graded(ok(a));
    graded(ok(a));
    const res = await submit(path, answerAll([a, b]));
    expect(res.status).toBe(502);
    expect(((await res.json()) as any).error).toContain("invalid LLM reply");
    expect(rows("SELECT * FROM review")).toHaveLength(0);
    expect(schedule(id).interval_days).toBe(7);
    graded(ok(a), ok(b));
    expect((await submit(path, answerAll([a, b]))).status).toBe(200);
    expect(rows("SELECT * FROM review")).toHaveLength(2);
  });

  it("records nothing when resolving a missed common word fails", async () => {
    const id = entry("Riegel", "bolt", 7);
    const path = await startQuiz([id], [common("Hund")]);
    const [a, b] = questionIds();
    graded(ok(a), miss(b));
    replies.push("nope", "nope");
    expect((await submit(path, answerAll([a, b]))).status).toBe(502);
    expect(rows("SELECT * FROM review")).toHaveLength(0);
    expect(schedule(id).interval_days).toBe(7);
  });
});

describe("submitting", () => {
  it("can't submit a batch twice", async () => {
    const id = entry("Riegel", "bolt");
    const path = await startQuiz([id]);
    const [q] = questionIds();
    graded(ok(q));
    await submit(path, answerAll([q]));
    expect((await submit(path, answerAll([q]))).status).toBe(409);
    expect(calls).toHaveLength(2);
    expect(schedule(id).interval_days).toBe(3);
  });

  it("refuses answers that don't match the current questions, and malformed bodies", async () => {
    const path = await startQuiz([], [common("Hund"), common("Apfel")]);
    const [a, b] = questionIds();
    expect((await submit(path, answerAll([a]))).status).toBe(409);
    expect((await submit(path, answerAll([a, b, 999]))).status).toBe(409);
    expect((await fromPage(`${path}/submit`, { answers: { [a]: 1, [b]: "x" } })).status).toBe(400);
    expect((await fromPage(`${path}/submit`, {})).status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it("rejects a foreign or missing Origin", async () => {
    const path = await startQuiz([], [common("Hund")]);
    const [q] = questionIds();
    for (const origin of ["https://evil.example", null]) expect((await submit(path, answerAll([q]), origin)).status).toBe(403);
    expect(rows("SELECT * FROM review")).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });
});

describe("quiz page flow", () => {
  it("offers Submit but not More questions until the batch is graded", async () => {
    const path = await startQuiz([], [common("Hund")]);
    const before = await page(path);
    expect(before).toContain('data-action="submit"');
    expect(before).not.toContain('data-action="more"');
    expect((await fromPage(`${path}/more`)).status).toBe(409);
    expect(calls).toHaveLength(1);
  });

  it("shows answers, verdicts and feedback after grading, the same on reload", async () => {
    const id = entry("Riegel", "bolt");
    const path = await startQuiz([id], [common("Hund")]);
    const [a, b] = questionIds();
    graded({ ...ok(a), issues: [{ error: "den Tür", correction: "die Tür" }] }, miss(b, "synonym"));
    reply({ entryId: null, gloss: "dog", content: CONTENT });
    await submit(path, { [a]: "Der <Riegel> klemmt.", [b]: "Das Tier bellt." });
    const html = await page(path);
    for (const s of ["Der &lt;Riegel&gt; klemmt.", "Das Tier bellt.", "Correct", "Miss", `Good ${a}.`, `No ${b}.`, "die Tür", "Facts right, but the target was <em>Hund</em>"]) {
      expect(html).toContain(s);
    }
    expect(html).not.toContain('data-action="submit"');
    expect(html).toContain('data-action="more"');
    expect(await page(path)).toBe(html);
  });

  it("shows only the latest batch, keeping earlier ones stored", async () => {
    const path = await startQuiz([], [common("Hund")]);
    const [q] = questionIds();
    graded(ok(q));
    await submit(path, answerAll([q]));
    reply({ targetQuestions: [], common: [common("Apfel")] });
    expect((await fromPage(`${path}/more`)).status).toBe(200);
    const html = await page(path);
    expect(html).toContain("Frage zu Apfel?");
    expect(html).not.toContain("Frage zu Hund?");
    expect(html).toContain('data-action="submit"');
    expect(rows("SELECT * FROM quiz_question")).toHaveLength(2);
  });

  it("offers More questions when the batch has none", async () => {
    const path = await startQuiz([], []);
    const html = await page(path);
    expect(html).toContain('data-action="more"');
    expect(html).not.toContain('data-action="submit"');
    expect((await submit(path, {})).status).toBe(409);
    reply({ targetQuestions: [], common: [common("Apfel")] });
    expect((await fromPage(`${path}/more`)).status).toBe(200);
  });

  it("has no Finish button or route", async () => {
    const path = await startQuiz([], [common("Hund")]);
    expect(await page(path)).not.toContain("Finish");
    expect((await fromPage(`${path}/finish`)).status).toBe(404);
  });
});
