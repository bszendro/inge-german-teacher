import { describe, it, expect } from "vitest";
import { saveSettings, loadSettings, type KeyValueStorage } from "../src/options.ts";

function fakeStorage(): KeyValueStorage & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(keys) { return Object.fromEntries(keys.map((k) => [k, data[k]]).filter(([, v]) => v !== undefined)); },
    async set(items) { Object.assign(data, items); },
  };
}

const sites = [{
  name: "Example",
  startUrl: "https://example.org/",
  urlPattern: "^https://www\\.watson\\.ch/",
  variant: "CH",
  fields: [{ name: "article", selectors: ["h2.title", "p.text"] }],
}];

describe("saveSettings", () => {
  it("saves the token and the site list", async () => {
    const s = fakeStorage();
    const r = await saveSettings(s, "tok", JSON.stringify(sites));
    expect(r).toEqual({ ok: true });
    expect(await loadSettings(s)).toEqual({ token: "tok", sites });
  });

  it("rejects invalid JSON with a clear message and saves nothing", async () => {
    const s = fakeStorage();
    const r = await saveSettings(s, "tok", "{ not json");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/^Site list is not valid JSON: /);
    expect(s.data).toEqual({});
  });

  it.each([
    ["not an array", `{}`, /must be a JSON array/],
    ["missing a name", JSON.stringify([{ ...sites[0], name: undefined }]), /sites\[0\]\.name must be a non-empty string/],
    ["blank name", JSON.stringify([{ ...sites[0], name: "  " }]), /sites\[0\]\.name must be a non-empty string/],
    ["missing a start URL", JSON.stringify([{ ...sites[0], startUrl: undefined }]), /sites\[0\]\.startUrl must be an http\(s\) URL/],
    ["start URL not a web address", JSON.stringify([{ ...sites[0], startUrl: "javascript:alert(1)" }]), /sites\[0\]\.startUrl must be an http\(s\) URL/],
    ["missing variant", JSON.stringify([{ ...sites[0], variant: "FR" }]), /sites\[0\]\.variant must be "DE" or "CH"/],
    ["bad regex", JSON.stringify([{ ...sites[0], urlPattern: "(" }]), /sites\[0\]\.urlPattern is not a valid regular expression/],
    ["no selectors", JSON.stringify([{ ...sites[0], fields: [{ name: "a", selectors: [] }] }]), /sites\[0\]\.fields\[0\]\.selectors must be a non-empty array/],
    ["no fields", JSON.stringify([{ ...sites[0], fields: [] }]), /sites\[0\]\.fields must be a non-empty array/],
  ])("rejects a site list that is %s", async (_n, json, msg) => {
    const s = fakeStorage();
    const r = await saveSettings(s, "tok", json);
    expect(!r.ok && r.error).toMatch(msg);
    expect(s.data).toEqual({});
  });

  it("rejects an empty token", async () => {
    const r = await saveSettings(fakeStorage(), "  ", JSON.stringify(sites));
    expect(!r.ok && r.error).toMatch(/token/i);
  });
});
