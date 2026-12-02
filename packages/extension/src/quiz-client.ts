import { TOKEN_HEADER, type CreateQuizRequest, type CreateQuizResponse } from "@inge/shared";
import { SERVER_URL } from "./capture.ts";

export type QuizResult = { ok: true; quizUrl: string } | { ok: false; error: string };

/** Asks the server to create a quiz for a captured article. */
export async function createQuiz(token: string, url: string, fetchImpl: typeof fetch = fetch): Promise<QuizResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${SERVER_URL}/quiz`, {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify({ url } satisfies CreateQuizRequest),
    });
  } catch {
    return { ok: false, error: "Inge server not running" };
  }
  if (res.ok) return { ok: true, quizUrl: ((await res.json()) as CreateQuizResponse).quizUrl };
  if (res.status === 401) return { ok: false, error: "Inge server rejected the token" };
  const detail = await res.json().then((b: { error?: string }) => b.error, () => undefined);
  return { ok: false, error: detail ? `quiz failed: ${detail}` : "quiz failed" };
}
