import {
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
  }
}
function onChange() {
  modified =
    saved !== fingerprint() && !!(title.value || data.value || context.value);
  status.textContent = modified
    ? "当前内容仅保留在本页，保存会新建一份草稿。"
    : "";
  render();
}
form.addEventListener("input", onChange);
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
