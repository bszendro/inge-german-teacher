import { describe, it, expect } from "vitest";
import { findSite, siteList, type Site } from "../src/sites.ts";
import { parseSites } from "../src/options.ts";

const extra: Site = {
  name: "Example", startUrl: "https://example.org/", urlPattern: "^https://example\\.org/",
  variant: "DE", fields: [{ name: "article", selectors: ["p"] }],
};

describe("built-in sites", () => {
  it("are listed with no user sites", () => {
    expect(siteList([]).map((s) => [s.name, s.variant, s.startUrl])).toEqual([
      ["watson", "CH", "https://www.watson.ch/"],
      ["tagesschau", "DE", "https://www.tagesschau.de/"],
      ["heise online", "DE", "https://www.heise.de/news/"],
      ["Golem", "DE", "https://www.golem.de/news/"],
    ]);
  });

  it.each([
    ["https://www.watson.ch/schweiz/1-a", "watson"],
    ["https://www.tagesschau.de/inland/a.html", "tagesschau"],
    ["https://www.heise.de/news/a.html", "heise online"],
    ["https://www.heise.de/forum/", undefined],
    ["https://www.golem.de/news/a.html", "Golem"],
    ["https://www.golem.de/specials/", undefined],
    ["https://example.org/a", undefined],
  ])("configure %s as %s", (url, name) => {
    expect(findSite([], url)?.name).toBe(name);
  });

  it("would pass the options page's own validation", () => {
    expect(parseSites(JSON.stringify(siteList([]))).ok).toBe(true);
  });
});

describe("user sites", () => {
  it("are added after the built-ins", () => {
    expect(siteList([extra]).map((s) => s.name)).toEqual(["watson", "tagesschau", "heise online", "Golem", "Example"]);
    expect(findSite([extra], "https://example.org/a")).toEqual(extra);
  });

  it("replace a built-in with the same urlPattern", () => {
    const mine = { ...extra, name: "my watson", urlPattern: "^https://www\\.watson\\.ch/" };
    expect(siteList([mine]).map((s) => s.name)).toEqual(["my watson", "tagesschau", "heise online", "Golem"]);
    expect(findSite([mine], "https://www.watson.ch/a")).toEqual(mine);
  });
});
