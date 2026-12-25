import { parseRecall, readRecallFields, recallBlocks, recallDefinition } from "../../lib/recall";
import { openRecallForm } from "../recall-composer";

interface CheckOptions {
  source: HTMLTextAreaElement;
  target: HTMLElement;
  editable: () => boolean;
  /** Replace a range of the source as one edit of the writer. */
  apply: (start: number, end: number, text: string) => void;
}
interface Row {
  text: string;
  problem?: boolean;
  action?: { label: string; run: () => void };
}
const shorten = (text: string, limit = 28) => {
  const characters = Array.from(text.replace(/\s+/gu, " ").trim());
  return characters.slice(0, limit).join("") + (characters.length > limit ? "…" : "");
};

/** Blocks that are awkward to edit as text: question cards, and lab tables with their charts. */
export function setupChecks({ source, target, editable, apply }: CheckOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let version = 0;
  let shown = "";

  function editCard(index: number) {
    const block = recallBlocks(source.value)[index];
    const card = block && readRecallFields(block.body);
    if (!card || !editable()) return;
    openRecallForm({
      title: "修改问题卡",
      hint: "改动写回这份文档，并像平时一样自动保存。发布过的文档要再次发布才会更新线上内容。",
      submit: "保存修改",
      card,
      editSource: true,
      returnFocus: () => focusRow(index),
      save: (next) => {
        const now = recallBlocks(source.value)[index];
        if (!editable() || !now || now.body !== block.body)
          throw new Error("正文在这期间有变化，请复制输入后重新打开。");
        apply(now.start, now.end, recallDefinition(next));
        void render().then(() => focusRow(index));
      },
    });
  }
  function focusRow(index: number) {
    (target.querySelector<HTMLElement>(`[data-card="${index}"]`) ?? source).focus();
  }
  function cardRows(): Row[] {
    const blocks = recallBlocks(source.value);
    return blocks.map((block, index) => {
      const card = readRecallFields(block.body);
      const name = blocks.length > 1 ? `问题卡 ${index + 1}` : "问题卡";
      let problem = "";
      try {
        parseRecall(block.body);
      } catch (error) {
        problem = error instanceof Error ? error.message : "格式有误。";
      }
      return {
        text: problem
          ? `${name}（第 ${block.line} 行）暂时不能展示：${problem}`
          : `${name}：${shorten(card!.question)}`,
        problem: Boolean(problem),
        action: card && {
          label: problem ? "用表单修复" : "修改",
          run: () => editCard(index),
        },
      };
    });
  }
  async function experimentRows(): Promise<Row[]> {
    if (!/^## 复测对比\s*$/m.test(source.value)) return [];
    const { checkExperiment } = await import("../../lib/experiment-archive");
    const result = checkExperiment(source.value);
    if (!result?.differences.length) return [];
    const { differences } = result;
    const listed = differences.slice(0, 3).join("；").replace(/。$/, "");
    const rest = differences.length > 3 ? `；另有 ${differences.length - 3} 处` : "";
    const update = () => {
      // Checked again: the text may have moved on since this row was drawn.
      const text = source.value;
      const synced = checkExperiment(text)?.synced ?? text;
      if (!editable() || synced === text) return sync(true);
      // Replace only the changed stretch, so the caret and undo stay close to it.
      let start = 0;
      while (text[start] === synced[start]) start++;
      let end = text.length, last = synced.length;
      while (end > start && last > start && text[end - 1] === synced[last - 1]) { end--; last--; }
      apply(start, end, synced.slice(start, last));
      void render().then(() => source.focus());
    };
    return [{
      text: `${listed.startsWith("测量表：") ? "" : "测量表与图表不一致。"}${listed}${rest}。`,
      problem: true,
      ...(result.synced === source.value ? {} : { action: { label: "按测量表更新", run: update } }),
    }];
  }
  async function render() {
    clearTimeout(timer);
    const current = ++version;
    const rows = editable() ? [...cardRows(), ...await experimentRows().catch(() => [])] : [];
    if (current !== version) return;
    const next = JSON.stringify(rows.map((row) => [row.text, row.action?.label]));
    if (next === shown) return;
    shown = next;
    target.hidden = !rows.length;
    let card = 0;
    target.replaceChildren(...rows.map((row) => {
      const item = document.createElement("p");
      item.classList.toggle("is-problem", Boolean(row.problem));
      const text = document.createElement("span");
      text.textContent = row.text;
      item.append(text);
      if (row.action) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "quiet-link";
        button.textContent = row.action.label;
        button.addEventListener("click", row.action.run);
        item.append(button);
        if (row.text.startsWith("问题卡")) button.dataset.card = String(card);
      }
      if (row.text.startsWith("问题卡")) card++;
      return item;
    }));
  }
  function sync(immediate = false) {
    clearTimeout(timer);
    if (immediate) void render();
    else timer = setTimeout(() => void render(), 400);
  }
  return { sync };
}
