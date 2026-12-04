import type { Variant } from "@inge/shared";
import type { FieldSpec } from "./extract.ts";

export interface Site {
  name: string;
  /** Opened when the site is clicked in the panel. */
  startUrl: string;
  /** Regular expression tested against the tab URL. */
  urlPattern: string;
  variant: Variant;
  fields: FieldSpec[];
}

const article = (...selectors: string[]): FieldSpec[] => [{ name: "article", selectors }];

const BUILTIN_SITES: Site[] = [
  {
    name: "watson", variant: "CH", startUrl: "https://www.watson.ch/", urlPattern: "^https://www\\.watson\\.ch/",
    fields: article("h2.watson-snippet__title", "div.watson-snippet__lead", "p.watson-snippet__text",
      "span.watson-snippet__legend", "h3.watson-snippet__subtitle"),
  },
  {
    name: "tagesschau", variant: "DE", startUrl: "https://www.tagesschau.de/", urlPattern: "^https://www\\.tagesschau\\.de",
    fields: article("h1.article-head__headline", "p.article-head__shorttext", "p.textabsatz",
      "h2.meldung__subhead", "p.absatzbild__info__text", "div.infobox"),
  },
  {
    name: "heise online", variant: "DE", startUrl: "https://www.heise.de/news/", urlPattern: "^https://www\\.heise\\.de/news/",
    fields: article("h1.a-article-header__title", "p.a-article-header__lead", "p.a-caption__text",
      "div.article-content > p", "h3.subheading"),
  },
  {
    name: "Golem", variant: "DE", startUrl: "https://www.golem.de/news/", urlPattern: "^https://www\\.golem\\.de/news/",
    fields: article("span.go-article-header__kicker", "span.go-article-header__title",
      "div.go-article-header__disclaimer", "div.go-article-header__series", "div.go-article-header__intro",
      "span.go-media__caption", "main > article > div > p", "main > article > p", "main > article > h2"),
  },
];

/** The built-in sites plus the user's; a user site with a built-in's urlPattern takes its place. */
export function siteList(userSites: Site[]): Site[] {
  const builtins = BUILTIN_SITES.map((b) => userSites.find((u) => u.urlPattern === b.urlPattern) ?? b);
  return [...builtins, ...userSites.filter((u) => !builtins.includes(u))];
}

export function findSite(userSites: Site[], url: string): Site | undefined {
  return siteList(userSites).find((s) => new RegExp(s.urlPattern).test(url));
}
