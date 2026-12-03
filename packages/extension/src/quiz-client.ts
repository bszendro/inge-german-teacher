import { TOKEN_HEADER, type CreateQuizRequest, type CreateQuizResponse } from "@inge/shared";
import { SERVER_URL } from "./capture.ts";

export type QuizResult = { ok: true; quizUrl: string } | { ok: false; error: string };
/** The background script's answer to the panel; undefined if it gave none. */
export type QuizReply = { ok: true } | { ok: false; error: string } | undefined;

const TIMEOUT_MS = 15_000;

/** Asks the server to create a quiz for a captured article. */
export async function createQuiz(token: string, url: string, fetchImpl: typeof fetch = fetch): Promise<QuizResult> {
  // Aborting also drops a late response, so a timed-out quiz is never opened.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${SERVER_URL}/quiz`, {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify({ url } satisfies CreateQuizRequest),
      signal: abort.signal,
    });
    if (res.ok) return { ok: true, quizUrl: ((await res.json()) as CreateQuizResponse).quizUrl };
    if (res.status === 401) return { ok: false, error: "Inge server rejected the token" };
    const detail = await res.json().then((b: { error?: string }) => b.error, () => undefined);
    return { ok: false, error: detail ? `quiz failed: ${detail}` : "quiz failed" };
  } catch {
    return { ok: false, error: abort.signal.aborted ? "quiz request timed out" : "Inge server not running" };
  } finally {
    clearTimeout(timer);
  }
}
