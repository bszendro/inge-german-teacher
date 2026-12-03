// The quiz page: rendered on the server, with a little client JS for the buttons.
import type { MissReason } from "./llm.ts";
import { BATCH_SIZE, hasUngraded, type QuizReview, type QuizView } from "./quiz.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const SCRIPT = `
const base = location.pathname;
const boxes = () => [...document.querySelectorAll("textarea[data-id]")];
/** While grading, neither the answers nor the hints may change. */
function setLocked(locked) {
  for (const t of boxes()) t.readOnly = locked;
  for (const h of document.querySelectorAll('button[data-action="hint"]')) h.disabled = locked;
}
async function send(path, body) {
  const res = await fetch(base + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "request failed: " + res.status);
  return data;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-action]");
  if (!b) return;
  const action = b.dataset.action;
  const error = document.getElementById("error");
  const label = b.textContent;
  b.disabled = true;
  error.textContent = "";
  try {
    if (action === "hint") {
      const { gloss } = await send("/hint/" + b.dataset.id);
      b.replaceWith(Object.assign(document.createElement("span"), { className: "gloss", textContent: "Hint: " + gloss }));
      return;
    }
    b.textContent = action === "submit" ? "Grading…" : "Writing questions…";
    let body;
    if (action === "submit") {
      body = { answers: Object.fromEntries(boxes().map((t) => [t.dataset.id, t.value])) };
      setLocked(true);
    }
    await send("/" + action, body);
    location.reload();
  } catch (err) {
    // The answers stay in the boxes, and the button becomes a retry.
    if (action === "submit") setLocked(false);
    b.disabled = false;
    b.textContent = action === "hint" ? label : "Retry";
    error.textContent = err.message;
  }
});`;

const MISS_LABELS: Record<MissReason, (lemma: string) => string> = {
  target_missing: () => "Target word missing",
  synonym: (lemma) => `Facts right, but the target was <em>${esc(lemma)}</em>`,
  wrong_meaning: () => "Wrong meaning",
  wrong_variant: () => "Target in the wrong variant",
  wrong_facts: () => "Facts don't match the article",
};

function renderReview(review: QuizReview, lemma: string): string {
  const verdict = review.verdict === "correct" ? "Correct" : `Miss: ${MISS_LABELS[review.missReason!](lemma)}`;
  const issues = review.issues.length
    ? `<ul>${review.issues.map((i) => `<li><s>${esc(i.error)}</s> → ${esc(i.correction)}</li>`).join("")}</ul>` : "";
  return `<div class="${review.verdict}"><strong>${verdict}</strong><div>${esc(review.feedback)}</div>${issues}</div>`;
}

export function renderQuizPage(quiz: QuizView): string {
  const questions = quiz.questions.map((q, i) => `
    <li>
      <p>${esc(q.text)}</p>
      <textarea rows="2" data-id="${q.id}" autocomplete="off" aria-label="Answer ${i + 1}"${q.review ? " readonly" : ""}>${esc(q.review?.answer ?? "")}</textarea>
      ${q.hintUsed ? `<span class="gloss">Hint: ${esc(q.gloss)}</span>` : q.review ? "" : `<button type="button" data-action="hint" data-id="${q.id}">Hint</button>`}
      ${q.review ? renderReview(q.review, q.lemma) : ""}
    </li>`).join("");
  const note = quiz.missing > 0
    ? `<p class="note">Only ${BATCH_SIZE - quiz.missing} of ${BATCH_SIZE} questions could be made this time.</p>` : "";
  const dueAbsentNote = quiz.dueAbsent > 0
    ? `<p class="note">${quiz.dueAbsent === 1 ? "1 due entry wasn't" : `${quiz.dueAbsent} due entries weren't`} in this article.</p>` : "";
  const control = hasUngraded(quiz)
    ? `<button type="button" data-action="submit">Submit</button>`
    : `<button type="button" data-action="more">More questions</button>`;
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Inge quiz</title>
<style>body{font:18px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}li{margin:1.2rem 0}textarea{width:100%;box-sizing:border-box;font:inherit;padding:.3rem}.gloss{color:#555;margin-left:.5rem}.note,#error{color:#a60}.correct,.miss{border-left:4px solid #2a7;padding-left:.6rem;margin-top:.4rem}.miss{border-color:#c43}ul{margin:.3rem 0}</style>
</head><body>
<h1>Quiz</h1>
<ol>${questions}</ol>
${note}
${dueAbsentNote}
${control}
<p id="error" role="alert"></p>
<script>${SCRIPT}</script>
</body></html>`;
}
