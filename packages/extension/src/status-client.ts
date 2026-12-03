import { TOKEN_HEADER, type StatusResponse } from "@inge/shared";
import { SERVER_URL } from "./capture.ts";

export interface Problem {
  message: string;
  /** The user can fix it on the options page. */
  fixInOptions: boolean;
}

const problem = (message: string, fixInOptions = false): Problem => ({ message, fixInOptions });

/** What stops Inge from working right now, or null if nothing does. */
export async function checkStatus(token: string, fetchImpl: typeof fetch = fetch): Promise<Problem | null> {
  if (!token) return problem("No token saved", true);
  try {
    const res = await fetchImpl(`${SERVER_URL}/status`, { headers: { [TOKEN_HEADER]: token }, cache: "no-store" });
    if (res.status === 401) return problem("Inge server rejected the token", true);
    if (!res.ok) return problem(`Inge server error ${res.status}`);
    const { apiKeySet } = (await res.json()) as StatusResponse;
    return apiKeySet ? null : problem("ANTHROPIC_API_KEY is not set on the Inge server");
  } catch {
    return problem("Inge server not running");
  }
}
