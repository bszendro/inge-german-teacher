// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountPanel, type PanelDeps } from "../src/panel.ts";
import { siteList } from "../src/sites.ts";
import type { QuizReply } from "../src/quiz-client.ts";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); });

const deps = (over: Partial<PanelDeps> = {}): PanelDeps => ({
  sites: siteList([]),
  onConfiguredPage: true,
  checkStatus: async () => null,
  requestQuiz: async () => ({ ok: true }),
  openTab: vi.fn(),
  openOptions: vi.fn(),
  ...over,
});
const settle = () => new Promise((r) => setTimeout(r));
const button = (name: string | RegExp) =>
  [...root.querySelectorAll("button")].find((b) => !b.closest("[hidden]") && new RegExp(name).test(b.textContent!));
const quizButton = () => button(/Quiz me on this article|Preparing quiz…/)!;
const visibleText = () => {
  const copy = root.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[hidden]").forEach((e) => e.remove());
  return copy.textContent!;
};

describe("panel on a configured page", () => {
  it("offers a quiz and the lookup hint, then the site list", () => {
    mountPanel(root, deps());
    expect(quizButton().textContent).toBe("Quiz me on this article");
    expect(quizButton().disabled).toBe(false);
    expect(visibleText()).toMatch(/Quiz me.*Alt-click a word to look it up.*watson/);
  });

  it("hides the quiz button and hint elsewhere", () => {
    mountPanel(root, deps({ onConfiguredPage: false }));
    expect(button(/Quiz/)).toBeUndefined();
    expect(visibleText()).not.toMatch(/Alt-click/);
    expect(visibleText()).toMatch(/watson/);
  });
});

describe("site list", () => {
  it("shows each site's name and variant flag, and opens its start URL on click", () => {
    const openTab = vi.fn();
    mountPanel(root, deps({ openTab }));
    expect([...root.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["🇨🇭 watson", "🇩🇪 tagesschau", "🇩🇪 heise online", "🇩🇪 Golem"]);
    button("tagesschau")!.click();
    expect(openTab).toHaveBeenCalledWith("https://www.tagesschau.de/");
  });
});

describe("problem notice", () => {
  it("is absent when nothing is wrong", async () => {
    mountPanel(root, deps());
    await settle();
    expect(visibleText().startsWith("Quiz me")).toBe(true);
    expect(button("Open options")).toBeUndefined();
  });

  it("comes first, disables the quiz button and leaves the sites usable", async () => {
    const openTab = vi.fn();
    mountPanel(root, deps({ openTab, checkStatus: async () => ({ message: "Inge server not running", fixInOptions: false }) }));
    await settle();
    expect(visibleText().startsWith("Inge server not running")).toBe(true);
    expect(button("Open options")).toBeUndefined();
    expect(quizButton().disabled).toBe(true);
    button("watson")!.click();
    expect(openTab).toHaveBeenCalled();
  });

  it("links to the options page for a token problem", async () => {
    const openOptions = vi.fn();
    mountPanel(root, deps({ openOptions, checkStatus: async () => ({ message: "No token saved", fixInOptions: true }) }));
    await settle();
    button("Open options")!.click();
    expect(openOptions).toHaveBeenCalled();
  });
});

describe("quiz button", () => {
  it("reads \"Preparing quiz…\" and is disabled while waiting", async () => {
    let reply!: (r: QuizReply) => void;
    const requestQuiz = vi.fn(() => new Promise<QuizReply>((r) => (reply = r)));
    mountPanel(root, deps({ requestQuiz }));
    quizButton().click();
    expect(quizButton().textContent).toBe("Preparing quiz…");
    expect(quizButton().disabled).toBe(true);
    reply({ ok: true });
    await settle();
    expect(quizButton().textContent).toBe("Quiz me on this article");
    expect(quizButton().disabled).toBe(false);
  });

  it.each<[string, PanelDeps["requestQuiz"], string]>([
    ["an error reply", async () => ({ ok: false, error: "quiz failed: boom" }), "quiz failed: boom"],
    ["no reply", async () => undefined, "no reply from the extension"],
    ["a closed message channel", async () => { throw new Error("port closed"); }, "no reply from the extension"],
  ])("is re-enabled after %s and shows the error", async (_n, requestQuiz, error) => {
    mountPanel(root, deps({ requestQuiz }));
    quizButton().click();
    await settle();
    expect(quizButton().disabled).toBe(false);
    expect(visibleText()).toContain(error);
  });

  it("clears the previous error when tried again", async () => {
    const replies: QuizReply[] = [{ ok: false, error: "boom" }, { ok: true }];
    mountPanel(root, deps({ requestQuiz: async () => replies.shift() }));
    quizButton().click();
    await settle();
    quizButton().click();
    await settle();
    expect(visibleText()).not.toContain("boom");
  });

  it("stays disabled after a quiz if a problem was found meanwhile", async () => {
    let found!: () => void;
    const checkStatus = () => new Promise<{ message: string; fixInOptions: boolean }>((r) => (found = () => r({ message: "x", fixInOptions: false })));
    mountPanel(root, deps({ checkStatus }));
    quizButton().click();
    found();
    await settle();
    expect(quizButton().disabled).toBe(true);
  });
});
