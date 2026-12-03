import { describe, it, expect, vi } from "vitest";
import { createQuiz } from "../src/quiz-client.ts";

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe("createQuiz", () => {
  it("posts the url with the token and returns the quiz page url", async () => {
    const f = vi.fn(async () => reply(200, { quizUrl: "http://127.0.0.1:8787/q/abc" }));
    expect(await createQuiz("tok", "https://x/a", f as any)).toEqual({ ok: true, quizUrl: "http://127.0.0.1:8787/q/abc" });
    const [url, init] = f.mock.calls[0] as any;
    expect(url).toBe("http://127.0.0.1:8787/quiz");
    expect(init.headers["x-inge-token"]).toBe("tok");
    expect(JSON.parse(init.body)).toEqual({ url: "https://x/a" });
  });
  it("reports a server that is not running", async () => {
    const f = vi.fn(async () => { throw new TypeError("fetch failed"); });
    expect(await createQuiz("t", "u", f as any)).toEqual({ ok: false, error: "Inge server not running" });
  });
  it("reports a rejected token", async () => {
    expect(await createQuiz("t", "u", (async () => reply(401)) as any)).toEqual({ ok: false, error: "Inge server rejected the token" });
  });
  it("reports the server's reason otherwise", async () => {
    expect(await createQuiz("t", "u", (async () => reply(502, { error: "boom" })) as any)).toEqual({ ok: false, error: "quiz failed: boom" });
  });
  it("gives up after 15 seconds", async () => {
    vi.useFakeTimers();
    try {
      // Like the real fetch: never answers, and rejects once aborted.
      const f = ((_url: string, init: RequestInit) =>
        new Promise((_ok, fail) => init.signal!.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError"))))) as any;
      let result: unknown;
      void createQuiz("t", "u", f).then((r) => (result = r));
      await vi.advanceTimersByTimeAsync(14_999);
      expect(result).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(result).toEqual({ ok: false, error: "quiz request timed out" });
    } finally {
      vi.useRealTimers();
    }
  });
});
