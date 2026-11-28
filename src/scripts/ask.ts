import {
  aiAsk,
  aiReindex,
  aiSearch,
  aiStatus,
  describeStatus,
  parseCitations,
  passageURL,
  type AiHit,
  type AiStatus,
} from "../lib/ai";
import { errorMessage } from "./manage/utilities";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>("ask-form");
const input = $<HTMLTextAreaElement>("ask-input");
const submit = $<HTMLButtonElement>("ask-submit");
const status = $("ask-status");
const answerSection = $("ask-answer");
const answerBody = $("ask-answer-body");
const results = $("ask-results");
const resultsTitle = $("ask-results-title");
const hitsList = $("ask-hits");
const indexStatus = $("ask-index-status");
const reindex = $<HTMLButtonElement>("ask-reindex");

let current: AiStatus | null = null;
let controller: AbortController | null = null;
let poll = 0;

const mode = () =>
  (document.querySelector<HTMLInputElement>('input[name="ask-mode"]:checked')?.value ?? "ask") as
    | "ask"
    | "search";

function syncMode() {
  const asking = mode() === "ask";
  submit.textContent = asking ? "提问" : "检索";
  input.placeholder = asking
    ? "例如：我之前是怎么排查 TCP 连接超时的？"
    : "描述你要找的内容，例如：goroutine 调度和抢占";
  const blocked = !current?.enabled || (asking && !current.chat);
  submit.disabled = blocked;
  if (current?.enabled && asking && !current.chat)
    status.textContent = "未配置问答模型（AI_CHAT_MODEL），请切换到语义检索。";
  else if (current?.enabled) status.textContent = "";
}

function renderStatus(next: AiStatus) {
  current = next;
  indexStatus.textContent = describeStatus(next);
  reindex.hidden = !next.enabled;
  reindex.disabled = next.indexing;
  if (!next.enabled) status.textContent = describeStatus(next);
  syncMode();
  clearTimeout(poll);
  if (next.indexing) poll = window.setTimeout(refreshStatus, 3000);
}

async function refreshStatus() {
  try {
    renderStatus(await aiStatus());
  } catch (error) {
    status.textContent = errorMessage(error);
  }
}

function hitItem(hit: AiHit, index?: number): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "ask-hit";
  if (index !== undefined) item.id = `ask-source-${index}`;
  const link = document.createElement("a");
  link.href = passageURL(hit);
  const title = document.createElement("strong");
  title.textContent = index !== undefined ? `[${index}] ${hit.title}` : hit.title;
  link.append(title);
  if (hit.heading) {
    const heading = document.createElement("span");
    heading.className = "ask-hit-heading";
    heading.textContent = hit.heading;
    link.append(heading);
  }
  const text = document.createElement("p");
  text.textContent = hit.text.length > 280 ? `${hit.text.slice(0, 280)}…` : hit.text;
  const score = document.createElement("span");
  score.className = "ask-hit-score";
  score.textContent = `相似度 ${hit.score.toFixed(2)}`;
  item.append(link, text, score);
  return item;
}

function renderHits(hits: AiHit[], numbered: boolean, title: string) {
  hitsList.replaceChildren(...hits.map((hit, i) => hitItem(hit, numbered ? i + 1 : undefined)));
  resultsTitle.textContent = title;
  results.hidden = hits.length === 0;
}

function renderAnswer(answer: string, sources: AiHit[]) {
  const paragraphs = answer.split(/\n{2,}/);
  answerBody.replaceChildren(
    ...paragraphs.map((paragraph) => {
      const p = document.createElement("p");
      for (const segment of parseCitations(paragraph, sources.length)) {
        if (segment.type === "text") {
          p.append(document.createTextNode(segment.text));
          continue;
        }
        const cite = document.createElement("a");
        cite.className = "ask-cite";
        cite.href = passageURL(sources[segment.index - 1]);
        cite.textContent = `[${segment.index}]`;
        cite.title = sources[segment.index - 1].title;
        p.append(cite);
      }
      return p;
    }),
  );
  answerSection.hidden = false;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || submit.disabled) return;
  controller?.abort();
  controller = new AbortController();
  const asking = mode() === "ask";
  submit.disabled = true;
  status.textContent = asking ? "正在检索资料并生成回答…" : "正在检索…";
  answerSection.hidden = true;
  try {
    if (asking) {
      const result = await aiAsk(text, controller.signal);
      renderAnswer(result.answer, result.sources);
      renderHits(result.sources, true, "依据的段落");
    } else {
      const result = await aiSearch(text, controller.signal);
      renderHits(result.hits, false, "相关段落");
      if (result.hits.length === 0) status.textContent = "没有找到相关段落。索引可能还在建立中。";
    }
    if (status.textContent?.startsWith("正在")) status.textContent = "";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    status.textContent = errorMessage(error);
  } finally {
    syncMode();
  }
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) form.requestSubmit();
});
document
  .querySelectorAll<HTMLInputElement>('input[name="ask-mode"]')
  .forEach((radio) => radio.addEventListener("change", syncMode));
reindex.addEventListener("click", async () => {
  reindex.disabled = true;
  try {
    renderStatus(await aiReindex());
    poll = window.setTimeout(refreshStatus, 1500);
  } catch (error) {
    indexStatus.textContent = errorMessage(error);
    reindex.disabled = false;
  }
});

const initial = new URLSearchParams(location.search).get("q");
if (initial) input.value = initial.slice(0, 500);
void refreshStatus();
