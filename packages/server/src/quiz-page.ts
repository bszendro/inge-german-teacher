// The quiz page: rendered on the server, with a little client JS for the buttons.
import { BATCH_SIZE, type QuizView } from "./quiz.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const SCRIPT = `
const base = location.pathname;
async function send(path) {
  const res = await fetch(base + path, { method: "POST" });
  if (!res.ok) throw new Error("request failed: " + res.status);
  return res.json();
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-action]");
  if (!b) return;
  b.disabled = true;
  try {
    if (b.dataset.action === "hint") {
      const { gloss } = await send("/hint/" + b.dataset.id);
      b.replaceWith(Object.assign(document.createElement("span"), { className: "gloss", textContent: "Hint: " + gloss }));
      return;
    }
    await send("/" + b.dataset.action);
    location.reload();
  } catch (err) {
    b.disabled = false;
    alert(err.message);
  }
});`;

export function renderQuizPage(quiz: QuizView): string {
  const questions = quiz.questions.map((q, i) => `
    <li>
      <p>${esc(q.text)}</p>
      <input type="text" name="answer-${q.id}" autocomplete="off" aria-label="Answer ${i + 1}">
      ${q.hintUsed ? `<span class="gloss">Hint: ${esc(q.gloss)}</span>` : quiz.finished ? "" : `<button type="button" data-action="hint" data-id="${q.id}">Hint</button>`}
    </li>`).join("");
  const note = quiz.missing > 0
    ? `<p class="note">Only ${BATCH_SIZE - quiz.missing} of ${BATCH_SIZE} questions could be made this time.</p>` : "";
  const controls = quiz.finished
    ? `<p>Quiz finished.</p>`
    : `<button type="button" data-action="more">More questions</button> <button type="button" data-action="finish">Finish</button>`;
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Inge quiz</title>
<style>body{font:18px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}li{margin:1.2rem 0}input{width:100%;font:inherit;padding:.3rem}.gloss{color:#555;margin-left:.5rem}.note{color:#a60}</style>
</head><body>
<h1>Quiz</h1>
<ol>${questions}</ol>
${note}
${controls}
<script>${SCRIPT}</script>
</body></html>`;
}
