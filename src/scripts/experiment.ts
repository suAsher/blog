import {
  AmbiguousMeasurements,
  confirmMeasurements,
  delta,
  experimentDraft,
  readMeasurements,
  runName,
} from "../lib/experiment";
import {
  type DocumentDetail,
  jsonRequest,
  requestJSON,
} from "../lib/documents";
import { shanghaiToday } from "../lib/quick-note";
import { element } from "./shared";

const form = document.querySelector<HTMLFormElement>("#measurements")!;
const title = form.querySelector<HTMLInputElement>("#run-title")!;
const data = form.querySelector<HTMLTextAreaElement>("#run-data")!;
const context = form.querySelector<HTMLTextAreaElement>("#run-context")!;
const preview = form.querySelector<HTMLElement>("#run-preview")!;
const example = form.querySelector<HTMLButtonElement>("#run-example")!;
const save = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
const status = form.querySelector<HTMLElement>("#run-status")!;
const draft = () =>
  experimentDraft(title.value, data.value, shanghaiToday(), context.value);
let saved = "";
let pending = false;
let modified = false;
const fingerprint = () =>
  JSON.stringify([title.value, data.value, context.value]);

function render() {
  preview.replaceChildren();
  example.hidden = !!(data.value || title.value || context.value);
  const changed = saved !== fingerprint();
  save.disabled = !changed || pending;
  if (!data.value.trim()) {
    preview.textContent = "填写数据后，这里会显示每轮测量值和变化率。";
    return;
  }
  try {
    for (const metric of readMeasurements(data.value)) {
      const figure = element("figure");
      const cap = element("figcaption");
      const values = metric.values;
      cap.append(
        element("span", "", metric.name + " · " + metric.unit),
        element("b", "", delta(values[0], values[values.length - 1])),
      );
      figure.append(cap);
      const scale = Math.max(...values) || 1;
      values.forEach((n, i) => {
        const row = element("div", "run-bar");
        const bar = element("i");
        bar.style.width = (n / scale) * 100 + "%";
        row.append(
          element("span", "", runName(i)),
          bar,
          element("span", "", String(n)),
        );
        figure.append(row);
      });
      preview.append(figure);
    }
  } catch (error) {
    preview.textContent = (error as Error).message;
    save.disabled = true;
    if (error instanceof AmbiguousMeasurements) preview.append(readingChoice(error));
  }
}
function readingChoice(problem: AmbiguousMeasurements) {
  const choices = element("div", "run-choices");
  for (const cells of [problem.grouped, problem.separate]) {
    const choice = element("button", "button", `${cells.length} 个值：${cells.join("、")}`);
    choice.type = "button";
    choice.addEventListener("click", () => {
      data.value = confirmMeasurements(data.value, problem, cells);
      onChange();
      data.focus({ preventScroll: true });
    });
    choices.append(choice);
  }
  return choices;
}
function onChange() {
  modified =
    saved !== fingerprint() && !!(title.value || data.value || context.value);
  status.textContent = modified
    ? "当前内容仅保留在本页，保存会新建一份草稿。"
    : "";
  render();
}
document.addEventListener(
  "click",
  (event) => {
    if (
      !(event.target instanceof Element) ||
      !event.target.closest("[data-logout]")
    )
      return;
    if (
      pending ||
      (modified && !confirm("实验输入尚未保存，确定丢弃并退出登录？"))
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (pending) status.textContent = "实验草稿正在保存，请稍后再退出。";
    }
  },
  true,
);
form.addEventListener("input", onChange);
form.addEventListener("experiment:reuse", (event) => {
  if (pending || (modified && !window.confirm("替换上方未保存的实验输入？")))
    return;
  const record = (
    event as CustomEvent<import("../lib/experiment-archive").ExperimentRecord>
  ).detail;
  title.value = ("复测 · " + record.title).slice(0, 120);
  data.value = record.metrics
    .map((m) => [m.name, m.unit, ...m.values].join("\t"))
    .join("\n");
  context.value = record.context.slice(0, context.maxLength);
  onChange();
  status.textContent =
    (record.context.length > context.maxLength
      ? "环境过长，已截取前 2400 字。"
      : "") + "已带入原记录的测量值。请替换本次数据，保存将新建草稿。";
  form.closest("section")?.scrollIntoView();
  data.focus({ preventScroll: true });
});
// "复用" in the archive starts from an old record; this starts from nothing.
form.addEventListener("experiment:new", () => {
  if (pending || (modified && !window.confirm("上方还有未保存的实验输入，清空并开始新实验？"))) return;
  title.value = data.value = context.value = "";
  saved = "";
  onChange();
  status.textContent = "已清空，可以录入新的实验。之前保存的草稿不受影响。";
  form.closest("section")?.scrollIntoView();
  title.focus({ preventScroll: true });
});
example.addEventListener("click", () => {
  if (data.value || title.value || context.value) return;
  title.value = "示例 · 推理队列复测";
  data.value = "吞吐量, tok/s, 120, 126, 144\n首字延迟, ms, 250, 240, 200";
  context.value = "仅用于演示的虚构数据。请按实际环境修改。";
  onChange();
});
form.querySelector("#run-copy")!.addEventListener("click", async () => {
  if (!form.reportValidity()) return;
  try {
    const { source } = draft();
    if (!navigator.clipboard)
      throw new Error("无法访问剪贴板，请先保存为草稿。");
    await navigator.clipboard.writeText(source);
    status.textContent = "已复制对比表与图表，可粘贴到实践记录。";
  } catch (error) {
    status.textContent =
      error instanceof DOMException
        ? "未获得复制权限，请先保存为草稿。"
        : (error as Error).message;
  }
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (pending || saved === fingerprint()) return;
  const original = fingerprint();
  pending = true;
  save.disabled = true;
  status.textContent = "正在保存实验记录…";
  try {
    const document = await requestJSON<DocumentDetail>(
      "/api/documents",
      jsonRequest("POST", draft()),
    );
    saved = original;
    modified = original !== fingerprint();
    const link = element("a", "", "继续编辑 →");
    link.href = "/manage/?id=" + encodeURIComponent(document.id);
    status.textContent = modified
      ? "上一版已保存，当前改动尚未保存。"
      : "已保存实验草稿。";
    status.append(link);
    form.dispatchEvent(new Event("experiment:saved"));
  } catch (error) {
    status.textContent = (error as Error).message;
  } finally {
    pending = false;
    render();
  }
});
window.addEventListener("beforeunload", (event) => {
  if (modified || pending) event.preventDefault();
});
render();
