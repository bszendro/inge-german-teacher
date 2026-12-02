import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadOrCreateToken } from "../src/token.ts";

describe("token", () => {
  it("is generated on first start and reused afterwards", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "inge-")), "data");
    const first = loadOrCreateToken(dir);
    const second = loadOrCreateToken(dir);
    expect(first.created).toBe(true);
    expect(second).toEqual({ token: first.token, created: false });
  });
});
