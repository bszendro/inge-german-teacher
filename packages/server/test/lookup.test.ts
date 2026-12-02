import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.ts";
import { createGateway, type LlmRequest } from "../src/llm.ts";
import { TOKEN_HEADER } from "@inge/shared";

const TOKEN = "t";
const URL1 = "https://www.watson.ch/a";
const TEXT = "Der Riegel klemmt. Er isst einen Riegel. Das Spiel fängt gleich an.";

let db: DatabaseSync;
let app: ReturnType<typeof createApp>;
let clock: Date;
let replies: string[]; // scripted replies, consumed in order
let calls: LlmRequest[];

const json = (v: unknown) => JSON.stringify(v);
const req = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", [TOKEN_HEADER]: TOKEN }, body: JSON.stringify(body) });
const look = (word: string, nth = 0, url = URL1) => {
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = TEXT.indexOf(word, offset + 1);
  return req("/lookup", { url, field: "article", offset, word });
};
const rows = (sql: string) => db.prepare(sql).all() as Array<Record<string, any>>;

beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  clock = new Date("2026-03-10T08:00:00.000Z");
  replies = [];
  calls = [];
  const llm = createGateway(
    { complete: async (r) => { calls.push(r); const x = replies.shift(); if (x === undefined) throw new Error("no scripted reply"); return x; } },
    { findLemma: "haiku-a", resolveMeaning: "haiku-b" },
  );
  app = createApp({ db, token: TOKEN, llm, now: () => clock });
  await req("/capture", { url: URL1, title: "T", variant: "CH", fields: { article: TEXT } });
});

const content = (over: Record<string, unknown> = {}) => ({
  grammar: { article: "der", plural: "Riegel", separablePrefix: null },
  variant: "common",
  otherVariant: null,
  thisMeaning: { english: "bolt", englishExamples: ["The bolt is stuck.", "Slide the bolt."], hungarian: "retesz", hungarianExample: "A retesz elakadt." },
  otherMeanings: [{ english: "bar", example: "He eats a chocolate bar." }, { english: "row", example: "A row of seats." }],
  ...over,
});
const newEntry = (lemma: string, gloss: string, over: Record<string, unknown> = {}) => {
  replies.push(json({ lemma }), json({ entryId: null, gloss, content: content(over) }));
};

describe("POST /lookup", () => {
  it("creates a learning entry due tomorrow with one occurrence", async () => {
    newEntry("Riegel", "bolt (door)");
    const res = await look("Riegel");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lookupId: 1, entryId: 1, lemma: "Riegel", gloss: "bolt (door)", content: content() });
    expect(JSON.parse(rows("SELECT content FROM entry")[0].content)).toEqual(content());
    expect(rows("SELECT * FROM entry")).toMatchObject([
      { lemma: "Riegel", gloss: "bolt (door)", state: "learning", interval_days: 1, due_at: "2026-03-11T08:00:00.000Z" },
    ]);
    expect(rows("SELECT * FROM occurrence")).toMatchObject([
      { entry_id: 1, article_id: 1, field: "article", offset: 4, sentence: "Der «Riegel» klemmt.", at: "2026-03-10T08:00:00.000Z", source: "lookup" },
    ]);
  });

  it("sends the marked sentence and variant to the LLM, with the configured models", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    expect(calls.map((c) => c.model)).toEqual(["haiku-a", "haiku-b"]);
    expect(calls[0].user).toContain("Der «Riegel» klemmt.");
    expect(calls[0].system).toContain("Swiss");
    expect(calls[1].user).toContain("Lemma: Riegel");
  });

  it("adds an occurrence to the same entry when the same meaning is looked up again", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 1, gloss: "ignored", content: null }));
    const res = await look("Riegel", 1);
    expect(await res.json()).toMatchObject({ entryId: 1, gloss: "bolt (door)" });
    expect(rows("SELECT * FROM entry")).toHaveLength(1);
    expect(rows("SELECT * FROM occurrence")).toHaveLength(2);
    // the candidate list offered to the LLM carried the gloss and an occurrence sentence
    expect(calls[3].user).toContain('id 1: "bolt (door)" (e.g. "Der «Riegel» klemmt.")');
  });

  it("creates a new entry for the same lemma in a different meaning", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: null, gloss: "bar (chocolate)", content: content() }));
    const res = await look("Riegel", 1);
    expect(await res.json()).toMatchObject({ entryId: 2, gloss: "bar (chocolate)" });
    expect(rows("SELECT lemma FROM entry")).toHaveLength(2);
  });

  it("puts a known entry back to learning with a 1-day interval", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    db.exec("UPDATE entry SET state='known', interval_days=30, due_at='2027-01-01T00:00:00.000Z'");
    clock = new Date("2026-04-01T12:00:00.000Z");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 1, gloss: "x", content: null }));
    await look("Riegel");
    expect(rows("SELECT * FROM entry")).toMatchObject([
      { state: "learning", interval_days: 1, due_at: "2026-04-02T12:00:00.000Z" },
    ]);
  });

  it("finds the lemma of a separable verb", async () => {
    newEntry("anfangen", "to begin");
    const res = await look("fängt");
    expect(await res.json()).toMatchObject({ lemma: "anfangen" });
  });

  it("rejects an offset/word mismatch without calling the LLM", async () => {
    const res = await req("/lookup", { url: URL1, field: "article", offset: 5, word: "Riegel" });
    expect(res.status).toBe(409);
    expect(calls).toHaveLength(0);
    expect(rows("SELECT * FROM entry")).toHaveLength(0);
  });

  it("reports an article that was not captured", async () => {
    const res = await look("Riegel", 0, "https://example.com/other");
    expect(res.status).toBe(404);
  });

  it("rejects an unknown field and a malformed body", async () => {
    expect((await req("/lookup", { url: URL1, field: "nope", offset: 0, word: "Der" })).status).toBe(400);
    expect((await req("/lookup", { url: URL1 })).status).toBe(400);
  });

  it("retries an invalid LLM reply once and then succeeds", async () => {
    replies.push("not json", json({ lemma: "Riegel" }), json({ entryId: null, gloss: "bolt (door)", content: content() }));
    const res = await look("Riegel");
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
  });

  it("returns an error when the LLM reply is invalid twice, and records nothing", async () => {
    replies.push(json({ lemma: "" }), json({ wrong: true }));
    const res = await look("Riegel");
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("invalid LLM reply");
    expect(calls).toHaveLength(2);
    expect(rows("SELECT * FROM entry")).toHaveLength(0);
  });

  it("treats a meaning that points at an unknown entry as an invalid reply", async () => {
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 99, gloss: "x", content: null }),
      json({ entryId: null, gloss: "bolt (door)", content: content() }));
    const res = await look("Riegel");
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
  });

  it("serves cached content for an existing entry without asking for it again", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 1, gloss: "bolt (door)", content: null }));
    const res = await look("Riegel", 1);
    expect(((await res.json()) as any).content).toEqual(content());
    expect(rows("SELECT content FROM entry")).toHaveLength(1);
    expect(JSON.parse(rows("SELECT content FROM entry")[0].content)).toEqual(content());
  });

  it("asks for content again when a matched legacy entry has none stored", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    db.exec("UPDATE entry SET content = NULL");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 1, gloss: "x", content: null }), json({ entryId: 1, gloss: "x", content: content() }));
    const res = await look("Riegel", 1);
    expect(res.status).toBe(200);
    expect(calls[3].user).toContain("[no content stored]");
    expect(rows("SELECT content FROM entry")[0].content).not.toBeNull();
  });

  it("answers a repeat click at the same offset from the stored result", async () => {
    newEntry("Riegel", "bolt (door)");
    const first = await (await look("Riegel")).json();
    db.exec("UPDATE entry SET state='known', interval_days=30, due_at='2027-01-01T00:00:00.000Z'");
    clock = new Date("2026-04-01T12:00:00.000Z");
    const again = await look("Riegel");
    expect(await again.json()).toEqual({ ...first, lookupId: 2 });
    expect(calls).toHaveLength(2);
    expect(rows("SELECT * FROM occurrence")).toHaveLength(1);
    expect(rows("SELECT * FROM entry")).toMatchObject([{ state: "learning", interval_days: 1, due_at: "2026-04-02T12:00:00.000Z" }]);
  });

  it("stores the variant tag and the other variant's equivalent", async () => {
    newEntry("Velo", "bicycle", { variant: "CH", otherVariant: "Fahrrad" });
    const res = await look("Riegel");
    expect(((await res.json()) as any).content).toMatchObject({ variant: "CH", otherVariant: "Fahrrad" });
  });

  describe("schema check rejects incomplete content", () => {
    const bad: Array<[string, (c: any) => void]> = [
      ["no Hungarian example", (c) => { delete c.thisMeaning.hungarianExample; }],
      ["no Hungarian translation", (c) => { c.thisMeaning.hungarian = " "; }],
      ["one English example", (c) => { c.thisMeaning.englishExamples = ["only one"]; }],
      ["variant-specific without the other variant", (c) => { c.variant = "CH"; c.otherVariant = null; }],
      ["unknown variant", (c) => { c.variant = "AT"; }],
      ["no grammar", (c) => { delete c.grammar; }],
      ["other meaning without example", (c) => { c.otherMeanings = [{ english: "bar" }]; }],
      ["no otherMeanings list", (c) => { delete c.otherMeanings; }],
    ];
    for (const [name, mutate] of bad) {
      it(name, async () => {
        const c = content();
        mutate(c);
        replies.push(json({ lemma: "Riegel" }), json({ entryId: null, gloss: "g", content: c }), json({ entryId: null, gloss: "g", content: c }));
        const res = await look("Riegel");
        expect(res.status).toBe(502);
        expect(rows("SELECT * FROM entry")).toHaveLength(0);
      });
    }
    it("accepts a word with no other meanings", async () => {
      newEntry("Riegel", "bolt (door)", { otherMeanings: [] });
      expect((await look("Riegel")).status).toBe(200);
    });
  });

  it("requires the token", async () => {
    const res = await app.request("/lookup", { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });
});

describe("POST /lookup/undo", () => {
  const undo = (lookupId: unknown) => req("/lookup/undo", { lookupId });
  const known = () => db.exec("UPDATE entry SET state='known', interval_days=35, due_at='2027-01-01T00:00:00.000Z'");

  it("removes an entry that the undone lookup created and that has nothing else", async () => {
    newEntry("Riegel", "bolt (door)");
    const { lookupId } = await (await look("Riegel")).json();
    expect((await undo(lookupId)).status).toBe(200);
    expect(rows("SELECT * FROM entry")).toHaveLength(0);
    expect(rows("SELECT * FROM occurrence")).toHaveLength(0);
  });

  it("restores a known entry's state, interval and due date exactly", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    known();
    clock = new Date("2026-04-01T12:00:00.000Z");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 1, gloss: "x", content: null }));
    const { lookupId } = await (await look("Riegel", 1)).json();
    expect((await undo(lookupId)).status).toBe(200);
    expect(rows("SELECT * FROM entry")).toMatchObject([{ state: "known", interval_days: 35, due_at: "2027-01-01T00:00:00.000Z" }]);
    expect(rows("SELECT * FROM occurrence")).toHaveLength(1);
  });

  it("keeps an entry that has other occurrences and restores its schedule", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    replies.push(json({ lemma: "Riegel" }), json({ entryId: 1, gloss: "x", content: null }));
    const { lookupId } = await (await look("Riegel", 1)).json();
    await undo(lookupId);
    expect(rows("SELECT * FROM entry")).toHaveLength(1);
    expect(rows("SELECT * FROM occurrence")).toHaveLength(1);
    expect(rows("SELECT * FROM occurrence")[0].offset).toBe(4);
  });

  it("undoes a repeat click answered from the stored result", async () => {
    newEntry("Riegel", "bolt (door)");
    await look("Riegel");
    known();
    const { lookupId } = await (await look("Riegel")).json();
    await undo(lookupId);
    expect(rows("SELECT * FROM entry")).toMatchObject([{ state: "known", interval_days: 35, due_at: "2027-01-01T00:00:00.000Z" }]);
    expect(rows("SELECT * FROM occurrence")).toHaveLength(1);
  });

  it("rejects an unknown or already undone lookup id and a malformed body", async () => {
    expect((await undo(99)).status).toBe(404);
    expect((await undo("x")).status).toBe(400);
    newEntry("Riegel", "bolt (door)");
    const { lookupId } = await (await look("Riegel")).json();
    await undo(lookupId);
    expect((await undo(lookupId)).status).toBe(404);
  });

  it("requires the token", async () => {
    const res = await app.request("/lookup/undo", { method: "POST", body: JSON.stringify({ lookupId: 1 }) });
    expect(res.status).toBe(401);
  });
});
