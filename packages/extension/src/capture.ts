import { DEFAULT_PORT, TOKEN_HEADER, type CaptureRequest, type CaptureResponse } from "@inge/shared";
import type { Settings } from "./options.ts";

export const SERVER_URL = `http://127.0.0.1:${DEFAULT_PORT}`;

export function findSite(settings: Settings, url: string) {
  return settings.sites.find((s) => new RegExp(s.urlPattern).test(url));
}

export async function postCapture(token: string, req: CaptureRequest, fetchImpl: typeof fetch = fetch): Promise<CaptureResponse> {
  const res = await fetchImpl(`${SERVER_URL}/capture`, {
    method: "POST",
    headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw new Error(res.status === 401 ? "server rejected the token" : `server error ${res.status}`);
  return (await res.json()) as CaptureResponse;
}
