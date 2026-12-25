import type { Annotation } from "../lib/annotations";
import { jsonRequest, requestJSON, type DocumentDetail } from "../lib/documents";
import { recallNoteContent, type RecallCard } from "../lib/recall";
import { shanghaiToday } from "../lib/quick-note";
import "../styles/recall.css";

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const value = document.createElement(tag);
  value.textContent = text;
  return value;
}
function field<K extends "textarea" | "input">(tag: K, id: string, text: string, value: string) {
  const label = node("label", text);
  const control = node(tag);
  control.id = id;
  control.value = value;
  label.htmlFor = id;
  label.append(control);
  return { label, control };
}

export interface RecallFormOptions {
  title: string;
  hint: string;
  submit: string;
  card: RecallCard;
  /** Offer the source address; a new card takes it from its annotation. */
  editSource?: boolean;
  signal?: AbortSignal;
  /** Runs while the form is locked. A thrown message is shown and the input stays. */
  save: (card: RecallCard) => Promise<void> | void;
  failureHint?: string;
  /** After closing without saving. */
  returnFocus: () => void;
}
/** One form for making and changing cards, so nobody has to write JSON. */
export function openRecallForm(options: RecallFormOptions) {
  const { signal } = options;
  if (signal?.aborted || document.getElementById("recall-compose")) return;
  const dialog = node("dialog");
  dialog.id = "recall-compose";
  dialog.className = "recall-compose";
  dialog.setAttribute("aria-labelledby", "recall-compose-title");
  const form = node("form");
  const title = node("h2", options.title);
  title.id = "recall-compose-title";
  const { label: questionLabel, control: question } = field("textarea", "recall-question-input", "复习问题", options.card.question);
  question.required = true;
  question.rows = 2;
  question.maxLength = 800; // Unicode character budget is checked by parseRecall.
  question.placeholder = "例如：为什么增加并发后，首个响应反而更慢？";
  const { label: answerLabel, control: answer } = field("textarea", "recall-answer-input", "参考解释", options.card.answer);
  answer.required = true;
  answer.rows = 7;
  answer.maxLength = 8000;
  const { label: sourceLabel, control: source } = field("input", "recall-source-input", "来源（选填）", options.card.source ?? "");
  source.type = "text";
  source.placeholder = "/articles/…/#annotation-…";
  sourceLabel.hidden = !options.editSource;
  const budget = node("p", "问题最多 400 字，解释最多 4000 字，整张卡片最多 12 KiB。内容按普通文字展示，引号和换行可以直接输入。");
  const error = node("p");
  error.className = "recall-compose-error";
  error.setAttribute("role", "status");
  const actions = node("div");
  actions.className = "recall-compose-actions";
  const cancel = node("button", "取消");
  cancel.type = "button";
  cancel.className = "button";
  const submit = node("button", options.submit);
  submit.type = "submit";
  submit.className = "button button-primary";
  actions.append(cancel, submit);
  form.append(title, node("p", options.hint), questionLabel, answerLabel, sourceLabel, budget, error, actions);
  dialog.append(form);
  document.body.append(dialog);
  let busy = false;
  let saved = false;
  const cleanup = () => {
    dialog.close();
    dialog.remove();
    signal?.removeEventListener("abort", cleanup);
    if (!signal?.aborted && !saved) options.returnFocus();
  };
  signal?.addEventListener("abort", cleanup, { once: true });
  dialog.addEventListener("close", cleanup, { once: true });
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  cancel.addEventListener("click", () => { if (!busy) dialog.close(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || signal?.aborted) return;
    error.textContent = "";
    const controls = [submit, cancel, question, answer, source];
    try {
      busy = true;
      controls.forEach((control) => { control.disabled = true; });
      await options.save({ question: question.value, answer: answer.value, ...(source.value.trim() ? { source: source.value } : {}) });
      if (signal?.aborted) return;
      saved = true;
      dialog.close();
    } catch (failure) {
      if (!signal?.aborted) error.textContent = `${failure instanceof Error ? failure.message : "保存结果未确认。"} ${options.failureHint ?? "输入已保留。"}`;
    } finally {
      busy = false;
      controls.forEach((control) => { control.disabled = false; });
    }
  });
  dialog.showModal();
  question.focus();
}

export function openRecallComposer(
  annotation: Annotation,
  trigger: HTMLButtonElement,
  signal: AbortSignal,
  onSaved: (note: DocumentDetail) => void,
) {
  openRecallForm({
    title: "把摘录变成一个问题",
    hint: "先写下你希望日后能独立回答的问题。保存为普通笔记草稿；发布后，可在阅读页加入现有回顾计划。原始批注继续保留。",
    submit: "保存问题卡草稿",
    card: { question: "", answer: [annotation.quote.exact, annotation.body].filter(Boolean).join("\n\n") },
    signal,
    failureHint: "输入已保留；连接中断时请先到写作空间核对是否已创建。",
    returnFocus: () => { if (trigger.isConnected) trigger.focus(); },
    save: async (card) => {
      const content = recallNoteContent(annotation, card.question, card.answer, shanghaiToday());
      const note = await requestJSON<DocumentDetail>("/api/documents", {
        ...jsonRequest("POST", content), signal,
      });
      // The dialog closes first, so the new link can take the focus.
      if (!signal.aborted) setTimeout(() => onSaved(note));
    },
  });
}
