import { describe, it, expect, vi } from "vitest";
import { lookupWord } from "../src/lookup-client.ts";

const req = { url: "u", field: "article", offset: 0, word: "Hund" };
const ok = { entryId: 1, lemma: "Hund", gloss: "dog", translation: "dog" };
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
