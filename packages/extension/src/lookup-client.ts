import { TOKEN_HEADER, type UndoRequest, type LookupRequest, type LookupResponse } from "@inge/shared";
import { SERVER_URL } from "./capture.ts";

export type LookupResult = { ok: true; lookup: LookupResponse } | { ok: false; error: string };

const NOT_RUNNING = "Inge server not running";

/** Error kinds the popup tells apart; everything else is a generic failure. */
class NotCaptured extends Error {}

async function post(token: string, req: LookupRequest, fetchImpl: typeof fetch): Promise<LookupResponse> {
  let res: Response;
  try {
    res = await fetchImpl(`${SERVER_URL}/lookup`, {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify(req),
    });
  } catch {
    throw new Error(NOT_RUNNING);
  }
  if (res.ok) return (await res.json()) as LookupResponse;
  if (res.status === 401) throw new Error("Inge server rejected the token");
  if (res.status === 404) throw new NotCaptured();
  if (res.status === 409) throw new Error("word changed on the page");
  const detail = await res.json().then((b: { error?: string }) => b.error, () => undefined);
  throw new Error(detail ? `lookup failed: ${detail}` : "lookup failed");
}

/** Looks the word up; if the server doesn't know the article yet, captures it first and retries once. */
export async function lookupWord(
  token: string,
  req: LookupRequest,
  captureArticle: () => Promise<void>,
  fetchImpl: typeof fetch = fetch,
): Promise<LookupResult> {
  try {
    try {
      return { ok: true, lookup: await post(token, req, fetchImpl) };
    } catch (e) {
      if (!(e instanceof NotCaptured)) throw e;
    }
    await captureArticle();
    return { ok: true, lookup: await post(token, req, fetchImpl) };
  } catch (e) {
    return { ok: false, error: e instanceof NotCaptured ? "lookup failed: article not captured" : (e as Error).message };
  }
}

export type UndoResult = { ok: true } | { ok: false; error: string };

/** Undoes a lookup ("I knew this"). */
export async function undoLookup(token: string, lookupId: number, fetchImpl: typeof fetch = fetch): Promise<UndoResult> {
  let res: Response;
  try {
    res = await fetchImpl(`${SERVER_URL}/lookup/undo`, {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify({ lookupId } satisfies UndoRequest),
    });
  } catch {
    return { ok: false, error: NOT_RUNNING };
  }
  if (res.ok) return { ok: true };
  if (res.status === 401) return { ok: false, error: "Inge server rejected the token" };
  const detail = await res.json().then((b: { error?: string }) => b.error, () => undefined);
  return { ok: false, error: detail ? `undo failed: ${detail}` : "undo failed" };
}
