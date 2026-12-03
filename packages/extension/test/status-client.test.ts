import { describe, it, expect, vi } from "vitest";
import { checkStatus } from "../src/status-client.ts";

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const returning = (res: Response) => (async () => res) as any;

describe("checkStatus", () => {
  it("finds no problem when the server accepts the token and has a key", async () => {
    const f = vi.fn(async () => reply(200, { apiKeySet: true }));
    expect(await checkStatus("tok", f as any)).toBeNull();
    const [url, init] = f.mock.calls[0] as any;
    expect(url).toBe("http://127.0.0.1:8787/status");
    expect(init.headers["x-inge-token"]).toBe("tok");
  });

  it("reports a missing token without asking the server", async () => {
    const f = vi.fn();
    expect(await checkStatus("", f as any)).toEqual({ message: "No token saved", fixInOptions: true });
    expect(f).not.toHaveBeenCalled();
  });

  it("reports a server that is not running", async () => {
    const f = (async () => { throw new TypeError("fetch failed"); }) as any;
    expect(await checkStatus("t", f)).toEqual({ message: "Inge server not running", fixInOptions: false });
  });

  it("reports a wrong token", async () => {
    expect(await checkStatus("t", returning(reply(401)))).toEqual({ message: "Inge server rejected the token", fixInOptions: true });
  });

  it("reports a server without an API key", async () => {
    expect(await checkStatus("t", returning(reply(200, { apiKeySet: false }))))
      .toEqual({ message: "ANTHROPIC_API_KEY is not set on the Inge server", fixInOptions: false });
  });

  it("reports any other server error", async () => {
    expect(await checkStatus("t", returning(reply(404)))).toEqual({ message: "Inge server error 404", fixInOptions: false });
  });
});
