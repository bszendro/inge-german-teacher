import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { createGateway, type LlmRequest } from "../src/llm.ts";
import { TOKEN_HEADER } from "@inge/shared";

const TOKEN = "t";
const ORIGIN = "http://127.0.0.1:8787";
const URL1 = "https://www.watson.ch/a";
const TEXT = "Der Riegel klemmt. Er isst einen Riegel. Das Spiel fängt gleich an. Der Hund bellt laut.";

let db: DatabaseSync;
let app: ReturnType<typeof createApp>;
let replies: string[];
let calls: LlmRequest[];
let clock: Date;

const json = (v: unknown) => JSON.stringify(v);
const rows = (sql: string) => db.prepare(sql).all() as Array<Record<string, any>>;
const post = (path: string, body: unknown = {}, headers: Record<string, string> = { [TOKEN_HEADER]: TOKEN }) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const fromPage = (path: string, origin: string | null = ORIGIN) =>
  app.request(path, { method: "POST", headers: origin === null ? {} : { origin } });
const quizPath = (quizUrl: string) => new URL(quizUrl).pathname;

const entry = (lemma: string, gloss: string, sentence: string, articleId = 1) => {
  const id = Number(db.prepare("INSERT INTO entry (lemma, gloss, state, interval_days, due_at, created_at) VALUES (?, ?, 'learning', 1, '9999', 'x')")
    .run(lemma, gloss).lastInsertRowid);
  db.prepare("INSERT INTO occurrence (entry_id, article_id, field, offset, sentence, at, source) VALUES (?, ?, 'article', 0, ?, 'x', 'lookup')")
    .run(id, articleId, sentence);
  return id;
};
const common = (lemma: string, question = `Frage zu ${lemma}?`) => ({ question, lemma, gloss: `gloss of ${lemma}`, sentence: "Der Hund bellt laut." });
const written = (targets: Array<[number, string]>, commons: unknown[] = []) => {
  replies.push(json({ targetQuestions: targets.map(([entryId, question]) => ({ entryId, question })), common: commons }));
};
const startQuiz = async () => {
  const res = await post("/quiz", { url: URL1 });
  expect(res.status).toBe(200);
  return quizPath(((await res.json()) as any).quizUrl);
};
/** Marks every question so far as graded, so more can be asked. */
const gradeAll = async (path: string) => {
  const ids = rows("SELECT id FROM quiz_question WHERE id NOT IN (SELECT question_id FROM review)").map((r) => r.id);
  replies.unshift(json({ results: ids.map((questionId) => ({ questionId, verdict: "correct", missReason: null, issues: [], feedback: "ok" })) }));
  const res = await app.request(`${path}/submit`, { method: "POST", headers: { origin: ORIGIN }, body: json({ answers: Object.fromEntries(ids.map((id) => [id, "x"])) }) });
  expect(res.status).toBe(200);
};
const page = async (path: string) => (await app.request(path)).text();

beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  replies = [];
  calls = [];
  const llm = createGateway(
    { complete: async (r) => { calls.push(r); const x = replies.shift(); if (x === undefined) throw new Error("no scripted reply"); return x; } },
    { findLemma: "h", resolveMeaning: "h", findDueEntriesInArticle: "due-x", writeQuestions: "sonnet-x", gradeAnswers: "h" },
  );
  clock = new Date("2026-03-10T12:00:00.000Z");
  app = createApp({ db, token: TOKEN, llm, origin: ORIGIN, now: () => clock });
  await post("/capture", { url: URL1, title: "Titel", variant: "CH", fields: { article: TEXT } });
});

describe("POST /quiz", () => {
  it("needs the token", async () => {
    const res = await post("/quiz", { url: URL1 }, {});
    expect(res.status).toBe(401);
    expect(rows("SELECT * FROM quiz")).toHaveLength(0);
  });

  it("rejects a malformed body and an article that was not captured", async () => {
    expect((await post("/quiz", {})).status).toBe(400);
    expect((await post("/quiz", { url: "https://example.com/x" })).status).toBe(404);
  });

  it("returns the quiz page url on the server's origin with a random id", async () => {
    written([], [common("a"), common("b"), common("c"), common("d")]);
    written([], [common("a"), common("b"), common("c"), common("d")]);
    const u1 = ((await (await post("/quiz", { url: URL1 })).json()) as any).quizUrl as string;
    const u2 = ((await (await post("/quiz", { url: URL1 })).json()) as any).quizUrl as string;
    expect(u1).toMatch(new RegExp(`^${ORIGIN}/q/[0-9a-f]{32}$`));
    expect(u1).not.toBe(u2);
  });

  it("records nothing when the LLM fails", async () => {
    replies.push("nope", "nope");
    expect((await post("/quiz", { url: URL1 })).status).toBe(502);
    expect(rows("SELECT * FROM quiz")).toHaveLength(0);
  });
});

describe("targets", () => {
  it("uses entries from this article before common words, with the article sentence", async () => {
    const riegel = entry("Riegel", "bolt (door)", "Der «Riegel» klemmt.");
    await post("/capture", { url: "https://www.watson.ch/b", title: "B", variant: "CH", fields: { article: "Anderer Artikel." } });
    entry("Fremd", "foreign", "Anderer Artikel.", 2);
    written([[riegel, "Was klemmt?"]], [common("Hund"), common("Spiel"), common("laut")]);
    const path = await startQuiz();
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe("sonnet-x");
    expect(calls[0].user).toContain(TEXT);
    expect(calls[0].user).toContain("Riegel");
    expect(calls[0].user).toContain("bolt (door)");
    expect(calls[0].user).toContain("Der Riegel klemmt.");
    expect(calls[0].user).not.toContain("Fremd");
    expect(calls[0].system).toContain("Swiss");
    expect(rows("SELECT entry_id, lemma, gloss, text FROM quiz_question ORDER BY id")).toEqual([
      { entry_id: riegel, lemma: "Riegel", gloss: "bolt (door)", text: "Was klemmt?" },
      { entry_id: null, lemma: "Hund", gloss: "gloss of Hund", text: "Frage zu Hund?" },
      { entry_id: null, lemma: "Spiel", gloss: "gloss of Spiel", text: "Frage zu Spiel?" },
    ]);
    const html = await page(path);
    expect(html).toContain("Was klemmt?");
    expect(html).toContain("Frage zu Hund?");
    expect(html).not.toContain("Frage zu laut?");
  });

  it("takes at most three entries and asks for no common words then", async () => {
    const ids = ["a", "b", "c", "d"].map((l) => entry(l, `g${l}`, `Satz «${l}».`));
    written(ids.slice(1).map((id, i) => [id, `Q${i}`] as [number, string]));
    await startQuiz();
    expect(rows("SELECT entry_id FROM quiz_question").map((r) => r.entry_id)).toHaveLength(3);
    expect(calls[0].user).toContain("k = 0");
  });

  it("'More questions' never reuses a target from the same quiz", async () => {
    const ids = ["a", "b", "c", "d"].map((l) => entry(l, `g${l}`, `Satz «${l}».`));
    written(ids.slice(1).map((id, i) => [id, `Q${i}`] as [number, string]));
    const path = await startQuiz();
    await gradeAll(path);
    written([[ids[0], "Q3"]], [common("x"), common("y"), common("z")]);
    expect((await fromPage(`${path}/more`)).status).toBe(200);
    const used = rows("SELECT entry_id, lemma FROM quiz_question ORDER BY id");
    expect(used.map((r) => r.lemma)).toEqual(["d", "c", "b", "a", "x", "y"]);
    // the second request told the LLM what was already asked
    expect(calls[2].user).toContain("Q0");
    expect(calls[2].user).toContain("Q2");
    expect(calls[2].user).toContain("id " + ids[0] + ":");
    expect(calls[2].user).not.toContain("id " + ids[1] + ":");
  });

  it("drops a common-word candidate whose lemma matches an earlier quiz target, and uses the spare", async () => {
    written([], [common("Hund"), common("Spiel"), common("laut"), common("Katze")]);
    const path = await startQuiz();
    expect(rows("SELECT lemma FROM quiz_question ORDER BY id").map((r) => r.lemma)).toEqual(["Hund", "Spiel", "laut"]);
    await gradeAll(path);
    written([], [common("hund"), common("Spiel"), common("Katze"), common("Maus"), common("Tisch")]);
    await fromPage(`${path}/more`);
    expect(rows("SELECT lemma FROM quiz_question ORDER BY id").map((r) => r.lemma)).toEqual(["Hund", "Spiel", "laut", "Katze", "Maus", "Tisch"]);
  });

  it("drops a common-word candidate whose sentence isn't in the article, and uses the spare", async () => {
    const invented = { ...common("Katze"), sentence: "Die Katze schläft." };
    written([], [invented, common("Hund"), common("Spiel"), common("laut")]);
    await startQuiz();
    expect(rows("SELECT lemma FROM quiz_question ORDER BY id").map((r) => r.lemma)).toEqual(["Hund", "Spiel", "laut"]);
  });

  it("stores the article's own wording when only spacing or quote style differs", async () => {
    await post("/capture", { url: URL1, title: "Titel", variant: "CH", fields: { article: "Er rief «Halt»\u00a0und ging." } });
    written([], [{ ...common("rufen"), sentence: 'Er rief "Halt" und ging.' }]);
    await startQuiz();
    expect(rows("SELECT sentence FROM quiz_question")).toEqual([{ sentence: "Er rief «Halt»\u00a0und ging." }]);
  });

  it("shows a note and keeps fewer questions when the generator can't fill all slots", async () => {
    written([], [common("Hund")]);
    const path = await startQuiz();
    expect(rows("SELECT * FROM quiz_question")).toHaveLength(1);
    const html = await page(path);
    expect(html).toContain("Only 1 of 3 questions could be made");
  });

  it("shows no note when all slots are filled", async () => {
    written([], [common("a"), common("b"), common("c"), common("d")]);
    expect(await page(await startQuiz())).not.toContain("could be made");
  });

  it("treats a reply missing a target's question as invalid", async () => {
    const id = entry("Riegel", "bolt", "Der «Riegel» klemmt.");
    replies.push(json({ targetQuestions: [], common: [] }), json({ targetQuestions: [], common: [] }));
    expect((await post("/quiz", { url: URL1 })).status).toBe(502);
    expect(calls).toHaveLength(2);
    expect(id).toBe(1);
  });
});

describe("due entries", () => {
  const OTHER = "https://www.watson.ch/b";
  /** An entry met in another article, whose next review date is `dueAt`. */
  const dueEntry = async (lemma: string, gloss: string, dueAt: string) => {
    await post("/capture", { url: OTHER, title: "B", variant: "CH", fields: { article: "Anderer Artikel." } });
    const { id: articleId } = db.prepare("SELECT id FROM article WHERE url = ?").get(OTHER) as { id: number };
    const id = entry(lemma, gloss, `Früher: «${lemma}».`, articleId);
    db.prepare("UPDATE entry SET due_at = ? WHERE id = ?").run(dueAt, id);
    return id;
  };
  const found = (...matches: Array<[number, string]>) => {
    replies.push(json({ matches: matches.map(([entryId, sentence]) => ({ entryId, sentence })) }));
  };
  const lemmas = () => rows("SELECT lemma FROM quiz_question ORDER BY id").map((r) => r.lemma);

  it("makes a due entry found in the article the first target, ahead of this article's entries and common words", async () => {
    const bellen = await dueEntry("bellen", "to bark", "2026-03-09T00:00:00.000Z");
    const riegel = entry("Riegel", "bolt (door)", "Der «Riegel» klemmt.");
    found([bellen, "Der Hund bellt laut."]);
    written([[bellen, "Was macht der Hund?"], [riegel, "Was klemmt?"]], [common("Spiel"), common("laut")]);
    const path = await startQuiz();
    expect(lemmas()).toEqual(["bellen", "Riegel", "Spiel"]);
    expect(rows("SELECT entry_id, sentence FROM quiz_question ORDER BY id")[0]).toEqual({ entry_id: bellen, sentence: "Der Hund bellt laut." });
    expect(calls.map((c) => c.model)).toEqual(["due-x", "sonnet-x"]);
    expect(calls[0].user).toContain("Titel");
    expect(calls[0].user).toContain(TEXT);
    expect(calls[0].user).toContain("bellen");
    expect(calls[0].user).toContain("to bark");
    expect(calls[0].user).toContain("Früher: bellen.");
    expect(calls[0].user).not.toContain("bolt (door)"); // due tomorrow or later: not sent
    expect(calls[0].system).toContain("Swiss");
    expect(await page(path)).toContain("Was macht der Hund?");
  });

  const SENTENCE = "Der Hund bellt laut.";
  const day = (n: number) => `2026-03-0${n}T00:00:00.000Z`;

  it("takes the most overdue matches first, whatever order the reply has", async () => {
    const d = await dueEntry("d", "gd", day(4));
    const b = await dueEntry("b", "gb", day(2));
    const a = await dueEntry("a", "ga", day(1));
    const c = await dueEntry("c", "gc", day(3));
    found([d, SENTENCE], [c, SENTENCE], [b, SENTENCE], [a, SENTENCE]);
    written([[a, "Q1"], [b, "Q2"], [c, "Q3"]]);
    await startQuiz();
    expect(lemmas()).toEqual(["a", "b", "c"]);
  });

  it("drops a match whose sentence isn't in the article, and an id it didn't ask about", async () => {
    const invented = await dueEntry("Katze", "cat", day(1));
    const bellen = await dueEntry("bellen", "to bark", day(2));
    found([invented, "Die Katze schläft."], [999, SENTENCE], [bellen, SENTENCE]);
    written([[bellen, "Q"]], [common("Spiel"), common("laut")]);
    await startQuiz();
    expect(lemmas()).toEqual(["bellen", "Spiel", "laut"]);
  });

  it("does not repeat a due entry that also has an occurrence in this article", async () => {
    const riegel = entry("Riegel", "bolt (door)", "Der «Riegel» klemmt.");
    db.prepare("UPDATE entry SET due_at = ? WHERE id = ?").run(day(1), riegel);
    found([riegel, "Der Riegel klemmt."]);
    written([[riegel, "Q"]], [common("Spiel"), common("laut")]);
    await startQuiz();
    expect(lemmas()).toEqual(["Riegel", "Spiel", "laut"]);
  });

  it("sends at most 300 due entries, the most overdue ones", async () => {
    const ids: number[] = [];
    // inserted newest first, so the order of ids is the opposite of how overdue they are
    for (let i = 0; i < 301; i++) ids.push(await dueEntry(`w${i}`, `g${i}`, new Date(Date.UTC(2026, 1, 1) - i * 60_000).toISOString()));
    found();
    written([], [common("a"), common("b"), common("c")]);
    const path = await startQuiz();
    const sent = [...calls[0].user.matchAll(/^- id (\d+):/gm)].map((m) => Number(m[1]));
    expect(sent).toHaveLength(300);
    expect(sent).not.toContain(ids[0]);
    expect(sent[0]).toBe(ids[300]);
    // the one that wasn't sent wasn't found either
    expect(await page(path)).toContain("301 due entries weren't in this article");
  });

  it("skips the call when nothing is due", async () => {
    await dueEntry("morgen", "tomorrow", "2026-03-10T12:00:00.001Z");
    written([], [common("a"), common("b"), common("c")]);
    const path = await startQuiz();
    expect(calls.map((c) => c.model)).toEqual(["sonnet-x"]);
    expect(await page(path)).not.toContain("weren't in this article");
  });

  it("counts an entry as due from the moment its review date arrives", async () => {
    const id = await dueEntry("jetzt", "now", clock.toISOString());
    found();
    written([], [common("a"), common("b"), common("c")]);
    const path = await startQuiz();
    expect(calls[0].user).toContain(`id ${id}:`);
    expect(await page(path)).toContain("1 due entry wasn't in this article");
  });

  it("shows how many due entries weren't found in this article", async () => {
    const matches: Array<[number, string]> = [];
    // four are in the article (one more than fits a batch), two are not, one match is made up
    for (const l of ["a", "b", "c", "d"]) matches.push([await dueEntry(l, `g${l}`, day(1)), SENTENCE]);
    await dueEntry("x", "gx", day(2));
    const invented = await dueEntry("y", "gy", day(2));
    found(...matches, [invented, "Erfunden."]);
    written(matches.slice(0, 3).map(([id], i) => [id, `Q${i}`] as [number, string]));
    expect(await page(await startQuiz())).toContain("2 due entries weren't in this article");
  });

  it("does not count a due entry as missing from the article when it was met there and became a target", async () => {
    const riegel = entry("Riegel", "bolt (door)", "Der «Riegel» klemmt.");
    db.prepare("UPDATE entry SET due_at = ? WHERE id = ?").run(day(1), riegel);
    found();
    written([[riegel, "Q"]], [common("Spiel"), common("laut")]);
    expect(await page(await startQuiz())).not.toContain("in this article");
  });

  it("does not count a due entry met in this article, even when it gets no question", async () => {
    const riegel = entry("Riegel", "bolt (door)", "Der «Riegel» klemmt.");
    db.prepare("UPDATE entry SET due_at = ? WHERE id = ?").run(day(4), riegel);
    const matches: Array<[number, string]> = [];
    for (const l of ["a", "b", "c"]) matches.push([await dueEntry(l, `g${l}`, day(1)), SENTENCE]);
    found(...matches);
    written(matches.map(([id], i) => [id, `Q${i}`] as [number, string]));
    expect(await page(await startQuiz())).not.toContain("in this article");
  });

  it("does not reuse a due entry used earlier in the same quiz", async () => {
    const bellen = await dueEntry("bellen", "to bark", day(1));
    const other = await dueEntry("x", "gx", day(2));
    found([bellen, SENTENCE]);
    written([[bellen, "Q"]], [common("Spiel"), common("laut")]);
    const path = await startQuiz();
    await gradeAll(path);
    // even once it is due again
    clock = new Date("2026-04-10T12:00:00.000Z");
    found([bellen, SENTENCE]);
    written([], [common("Hund"), common("Riegel"), common("essen")]);
    expect((await fromPage(`${path}/more`)).status).toBe(200);
    expect(calls.at(-2)!.user).toContain(`id ${other}:`);
    expect(calls.at(-2)!.user).not.toContain(`id ${bellen}:`);
    expect(lemmas()).toEqual(["bellen", "Spiel", "laut", "Hund", "Riegel", "essen"]);
    expect(await page(path)).toContain("1 due entry wasn't in this article");
  });

  it("reads a reply that explains itself before the JSON", async () => {
    const bellen = await dueEntry("bellen", "to bark", day(1));
    replies.push(`Entry {${bellen}} does appear.\n\n${json({ matches: [{ entryId: bellen, sentence: SENTENCE }] })}`);
    written([[bellen, "Q"]], [common("Spiel"), common("laut")]);
    await startQuiz();
    expect(lemmas()).toEqual(["bellen", "Spiel", "laut"]);
  });

  it("records nothing when finding due entries fails", async () => {
    await dueEntry("bellen", "to bark", day(1));
    replies.push("nope", json({ matches: "none" }));
    expect((await post("/quiz", { url: URL1 })).status).toBe(502);
    expect(rows("SELECT * FROM quiz")).toHaveLength(0);
  });
});

describe("quiz page", () => {
  it("does not show the article, and needs no token", async () => {
    written([], [common("Hund"), common("Spiel"), common("laut")]);
    const html = await page(await startQuiz());
    expect(html).not.toContain("Der Riegel klemmt");
    expect(html).toContain("<textarea");
  });

  it("escapes question text", async () => {
    written([], [common("Hund", "<script>alert(1)</script>"), common("a"), common("b")]);
    const html = await page(await startQuiz());
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;");
  });

  it("answers 404 for an unknown quiz id", async () => {
    expect((await app.request("/q/" + "0".repeat(32))).status).toBe(404);
  });

  it("the hint reveals the stored gloss for an entry and the reply's gloss for a common word, and is recorded", async () => {
    const riegel = entry("Riegel", "bolt (door)", "Der «Riegel» klemmt.");
    written([[riegel, "Was klemmt?"]], [common("Hund"), common("Spiel"), common("laut")]);
    const path = await startQuiz();
    const [q1, q2] = rows("SELECT id FROM quiz_question ORDER BY id").map((r) => r.id);
    expect(await (await fromPage(`${path}/hint/${q1}`)).json()).toEqual({ gloss: "bolt (door)" });
    expect(await (await fromPage(`${path}/hint/${q2}`)).json()).toEqual({ gloss: "gloss of Hund" });
    expect(rows("SELECT hint_used FROM quiz_question ORDER BY id").map((r) => r.hint_used)).toEqual([1, 1, 0]);
    expect((await fromPage(`${path}/hint/9999`)).status).toBe(404);
    expect(await page(path)).toContain("bolt (door)");
  });
});

describe("Origin protection", () => {
  it.each(["more", "hint/1"])("rejects a foreign or missing Origin on /%s", async (action) => {
    written([], [common("a"), common("b"), common("c")]);
    const path = await startQuiz();
    for (const origin of ["https://evil.example", "http://127.0.0.1:9999", null]) {
      const res = await fromPage(`${path}/${action}`, origin);
      expect(res.status).toBe(403);
    }
    expect(rows("SELECT hint_used FROM quiz_question").every((r) => r.hint_used === 0)).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
