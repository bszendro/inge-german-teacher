import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Returns the stored token, generating and persisting one on first use. */
export function loadOrCreateToken(dataDir: string): { token: string; created: boolean } {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "token");
  if (existsSync(file)) return { token: readFileSync(file, "utf8").trim(), created: false };
  const token = randomBytes(32).toString("hex");
  writeFileSync(file, token + "\n", { mode: 0o600 });
  return { token, created: true };
}
