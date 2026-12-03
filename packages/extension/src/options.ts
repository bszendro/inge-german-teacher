import type { FieldSpec } from "./extract.ts";
import type { Site } from "./sites.ts";

export interface Settings {
  token: string;
  /** Only the user's extra sites; see siteList for the full list. */
  sites: Site[];
}

/** The subset of chrome.storage.local the extension uses. */
export interface KeyValueStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isWebUrl = (v: unknown): v is string => typeof v === "string" && URL.canParse(v) && /^https?:$/.test(new URL(v).protocol);
const nonEmptyArray = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0;

export function parseSites(json: string): Result<{ sites: Site[] }> {
  let raw: unknown;
  try { raw = JSON.parse(json); }
  catch (e) { return { ok: false, error: `Site list is not valid JSON: ${(e as Error).message}` }; }
  if (!Array.isArray(raw)) return { ok: false, error: "Site list must be a JSON array of sites." };

  const sites: Site[] = [];
  for (const [i, s] of raw.entries()) {
    const at = `sites[${i}]`;
    if (!isObj(s)) return { ok: false, error: `${at} must be an object.` };
    if (typeof s.name !== "string" || !s.name.trim()) return { ok: false, error: `${at}.name must be a non-empty string.` };
    if (!isWebUrl(s.startUrl)) return { ok: false, error: `${at}.startUrl must be an http(s) URL.` };
    if (typeof s.urlPattern !== "string") return { ok: false, error: `${at}.urlPattern must be a string.` };
    try { new RegExp(s.urlPattern); }
    catch { return { ok: false, error: `${at}.urlPattern is not a valid regular expression.` }; }
    if (s.variant !== "DE" && s.variant !== "CH") return { ok: false, error: `${at}.variant must be "DE" or "CH".` };
    if (!nonEmptyArray(s.fields)) return { ok: false, error: `${at}.fields must be a non-empty array.` };
    const fields: FieldSpec[] = [];
    for (const [j, f] of s.fields.entries()) {
      const fat = `${at}.fields[${j}]`;
      if (!isObj(f) || typeof f.name !== "string" || !f.name) return { ok: false, error: `${fat}.name must be a non-empty string.` };
      if (!nonEmptyArray(f.selectors) || !f.selectors.every((x) => typeof x === "string" && x))
        return { ok: false, error: `${fat}.selectors must be a non-empty array of CSS selectors.` };
      fields.push({ name: f.name, selectors: f.selectors as string[] });
    }
    sites.push({ name: s.name.trim(), startUrl: s.startUrl, urlPattern: s.urlPattern, variant: s.variant, fields });
  }
  return { ok: true, sites };
}

export async function saveSettings(storage: KeyValueStorage, token: string, sitesJson: string): Promise<Result> {
  const t = token.trim();
  if (!t) return { ok: false, error: "The token must not be empty." };
  const parsed = parseSites(sitesJson);
  if (!parsed.ok) return parsed;
  await storage.set({ token: t, sites: parsed.sites });
  return { ok: true };
}

/** Read when needed (never cached), so changes apply without reloading the extension. */
export async function loadSettings(storage: KeyValueStorage): Promise<Settings> {
  const { token, sites } = await storage.get(["token", "sites"]);
  return { token: typeof token === "string" ? token : "", sites: Array.isArray(sites) ? (sites as Site[]) : [] };
}
