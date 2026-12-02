import { describe, it, expect, vi } from "vitest";
import { lookupWord, undoLookup } from "../src/lookup-client.ts";

const req = { url: "u", field: "article", offset: 0, word: "Hund" };
const ok = { lookupId: 1, entryId: 1, lemma: "Hund", gloss: "dog", content: {} };
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe("lookupWord", () => {
  it("returns the lookup", async () => {
    const f = vi.fn(async () => reply(200, ok));
    expect(await lookupWord("t", req, async () => {}, f as any)).toEqual({ ok: true, lookup: ok });
  });
  it("captures the article and retries when the server doesn't know it", async () => {
    const f = vi.fn().mockResolvedValueOnce(reply(404)).mockResolvedValueOnce(reply(200, ok));
    const capture = vi.fn(async () => {});
    expect(await lookupWord("t", req, capture, f as any)).toEqual({ ok: true, lookup: ok });
    expect(capture).toHaveBeenCalledOnce();
  });
  it("reports a server that is not running", async () => {
    const f = vi.fn(async () => { throw new TypeError("fetch failed"); });
    expect(await lookupWord("t", req, async () => {}, f as any)).toEqual({ ok: false, error: "Inge server not running" });
  });
  it("reports a changed word", async () => {
    const f = vi.fn(async () => reply(409, { error: "x" }));
    expect(await lookupWord("t", req, async () => {}, f as any)).toEqual({ ok: false, error: "word changed on the page" });
  });
  it("reports a failed lookup with the server's reason", async () => {
    const f = vi.fn(async () => reply(502, { error: "boom" }));
    expect(await lookupWord("t", req, async () => {}, f as any)).toEqual({ ok: false, error: "lookup failed: boom" });
  });
  it("reports a failing capture", async () => {
    const f = vi.fn(async () => reply(404));
    const capture = async () => { throw new Error("site is not configured"); };
    expect(await lookupWord("t", req, capture, f as any)).toEqual({ ok: false, error: "site is not configured" });
  });
});

describe("undoLookup", () => {
  it("posts the lookup id with the token", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => reply(200, { ok: true }));
    expect(await undoLookup("t", 7, f as any)).toEqual({ ok: true });
    expect(f.mock.calls[0][0]).toMatch(/\/lookup\/undo$/);
    expect(JSON.parse(f.mock.calls[0][1].body as string)).toEqual({ lookupId: 7 });
  });
  it("reports server errors and an unreachable server", async () => {
    expect(await undoLookup("t", 7, (async () => reply(404, { error: "unknown lookup" })) as any)).toEqual({ ok: false, error: "undo failed: unknown lookup" });
    expect(await undoLookup("t", 7, (async () => { throw new Error("x"); }) as any)).toEqual({ ok: false, error: "Inge server not running" });
  });
});
