// The action popup opened by the extension icon.
import { FLAG } from "./popup.ts";
import type { QuizReply } from "./quiz-client.ts";
import type { Site } from "./sites.ts";
import type { Problem } from "./status-client.ts";

export interface PanelDeps {
  sites: Site[];
  onConfiguredPage: boolean;
  checkStatus(): Promise<Problem | null>;
  requestQuiz(): Promise<QuizReply>;
  openTab(url: string): void;
  openOptions(): void;
}

const QUIZ_LABEL = "Quiz me on this article";
const NO_REPLY = "no reply from the extension";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = className;
  return e;
}

function button(text: string, onClick: () => void, className = "") {
  const b = el("button", text, className);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

export function mountPanel(root: HTMLElement, deps: PanelDeps): void {
  const notice = el("p", "", "problem");
  notice.hidden = true;

  const quiz = el("section");
  quiz.hidden = !deps.onConfiguredPage;
  const quizButton = button(QUIZ_LABEL, () => void startQuiz(), "quiz");
  const quizError = el("p", "", "error");
  quizError.hidden = true;
  quiz.append(quizButton, el("p", "Alt-click a word to look it up", "hint"), quizError);

  const list = el("ul");
  for (const site of deps.sites) {
    const item = el("li");
    item.append(button(`${FLAG[site.variant]} ${site.name}`, () => deps.openTab(site.startUrl), "site"));
    list.append(item);
  }
  root.append(notice, quiz, list);

  // Only held here: a reopened panel starts with an enabled button again.
  let preparing = false, broken = false;
  const render = () => {
    quizButton.textContent = preparing ? "Preparing quiz…" : QUIZ_LABEL;
    quizButton.disabled = preparing || broken;
  };

  async function startQuiz() {
    preparing = true;
    quizError.hidden = true;
    render();
    const reply = await deps.requestQuiz().catch(() => undefined);
    preparing = false;
    if (!reply?.ok) {
      quizError.textContent = reply?.error ?? NO_REPLY;
      quizError.hidden = false;
    }
    render();
  }

  void deps.checkStatus().then((problem) => {
    if (!problem) return;
    broken = true;
    notice.textContent = problem.message;
    if (problem.fixInOptions) notice.append(" ", button("Open options", () => deps.openOptions(), "link"));
    notice.hidden = false;
    render();
  });
}
