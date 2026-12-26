import {
  ApiError,
  requestJSON,
  jsonRequest,
  type DocumentList,
  type DocumentDetail,
} from "../lib/documents";
import {
  analysisCSV,
  analysisDraft,
  compareRecords,
  displayValue,
  readRecord,
  recordName,
  recordSummary,
  savedTime,
  maximumRecords,
  type Method,
  type ExperimentRecord,
} from "../lib/experiment-archive";
import { shanghaiToday } from "../lib/quick-note";
import { element } from "./shared";

const section = document.querySelector<HTMLElement>("#archive")!;
const pick = <T extends HTMLElement = HTMLElement>(id: string) =>
  section.querySelector<T>("#archive-" + id)!;
const form = pick<HTMLFormElement>("filter");
const query = form.querySelector("input")!;
const list = pick("list"),
  count = pick("count"),
  error = pick("error"),
  result = pick("results"),
  status = pick("status");
const reference = pick<HTMLSelectElement>("reference"),
  method = pick<HTMLSelectElement>("method");
const prev = pick<HTMLButtonElement>("prev"),
  next = pick<HTMLButtonElement>("next"),
  save = pick<HTMLButtonElement>("save");
const measurements = document.querySelector<HTMLFormElement>("#measurements")!;
const pageSize = 6;
const selected = new Map<string, ExperimentRecord>();
const records = () => Array.from(selected.values());
/** What became of a selected record since it was ticked. The comparison keeps the chosen version. */
type Newest = { version: number; record?: ExperimentRecord } | "gone";
const newest = new Map<string, Newest>();
const lifetime = new AbortController();
const { signal } = lifetime;
let offset = 0,
  term = "",
  loaded = 0,
  reading = false,
  saving = false;
let comparable = false;
let savedKey = "",
  savedID = "";
const key = () =>
  JSON.stringify([
    records().map((r) => [r.id, r.version]),
    reference.value,
    method.value,
  ]);

// A record corrected in another tab must not keep its old line here.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (!reading && !list.contains(document.activeElement)) void load(offset);
  else void checkSelected();
});
let checks = 0;
/** Selected records can leave the list when it is filtered, so ask about them by themselves. */
async function checkSelected() {
  const ticket = ++checks;
  const found = await Promise.all(records().map(async ({ id, version }): Promise<[string, Newest | undefined] | undefined> => {
    try {
      const detail = await requestJSON<DocumentDetail>("/api/documents/" + encodeURIComponent(id), { signal });
      if (detail.status === "trash") return [id, "gone"];
      if (detail.version === version) return [id, undefined];
      try {
        return [id, { version: detail.version, record: readRecord(detail) }];
      } catch {
        return [id, { version: detail.version }];
      }
    } catch (e) {
      return e instanceof ApiError && e.status === 404 ? [id, "gone"] : undefined;
    }
  }));
  if (ticket !== checks || signal.aborted) return;
  const before = JSON.stringify([...newest]);
  for (const item of found) {
    if (!item || !selected.has(item[0])) continue;
    if (item[1]) newest.set(item[0], item[1]);
    else newest.delete(item[0]);
  }
  if (before !== JSON.stringify([...newest])) render();
}
function updateNote(record: ExperimentRecord) {
  const update = newest.get(record.id);
  if (!update) return undefined;
  const note = element("div", "archive-update");
  note.setAttribute("role", "note");
  const using = "正在用 v" + record.version;
  if (update === "gone") {
    note.append(element("p", "", using + "。原记录已在垃圾箱里或永久删除，这里的对比不受影响。"));
    return note;
  }
  const same = update.record && JSON.stringify(update.record.metrics) === JSON.stringify(record.metrics);
  note.append(element("p", "", using + "，已有 v" + update.version + "：" +
    (!update.record ? "新版读不出测量表，请打开原记录查看。" : same ? "测量值相同。" : recordSummary(update.record))));
  if (update.record) {
    const swap = element("button", "", "换成 v" + update.version);
    swap.setAttribute("aria-label", "把 " + record.title + " 换成 v" + update.version);
    swap.onclick = () => {
      selected.set(record.id, update.record!);
      newest.delete(record.id);
      render();
      pick("selected").querySelector<HTMLElement>(`details[data-id="${record.id}"] summary`)?.focus();
    };
    note.append(swap);
  }
  return note;
}
pick("new").addEventListener("click", () => measurements.dispatchEvent(new CustomEvent("experiment:new")));

function syncBoxes() {
  list.querySelectorAll("input").forEach((box) => {
    const snapshot = selected.get(box.value);
    box.checked = !!snapshot;
    const versionHint =
      box.parentElement!.querySelector<HTMLElement>(".archive-version")!;
    versionHint.hidden =
      !snapshot || snapshot.version === Number(box.dataset.version);
    versionHint.textContent = versionHint.hidden
      ? ""
      : "对比使用 v" + snapshot!.version + "，重新勾选可更新。";
    box.disabled = reading || (!box.checked && selected.size >= maximumRecords);
  });
  pick<HTMLButtonElement>("clear").disabled = reading;
}
function editLink(id: string, label: string) {
  const link = element("a", "", label);
  link.href = "/manage/?id=" + encodeURIComponent(id);
  return link;
}
async function toggle(box: HTMLInputElement) {
  error.textContent = "";
  if (!box.checked) {
    selected.delete(box.value);
    newest.delete(box.value);
    render();
    return;
  }
  if (reading || selected.size >= maximumRecords) return syncBoxes();
  reading = true;
  syncBoxes();
  box.checked = true;
  try {
    const detail = await requestJSON<DocumentDetail>(
      "/api/documents/" + encodeURIComponent(box.value),
      { signal },
    );
    if (signal.aborted) return;
    selected.set(detail.id, readRecord(detail));
    newest.delete(detail.id);
    render();
  } catch (e) {
    if (!signal.aborted) error.textContent = (e as Error).message;
  } finally {
    reading = false;
    syncBoxes();
  }
}
/** The stored description is free text; only the table says what was measured. */
async function summarize(id: string, target: HTMLElement) {
  try {
    const detail = await requestJSON<DocumentDetail>("/api/documents/" + encodeURIComponent(id), { signal });
    target.textContent = recordSummary(readRecord(detail));
  } catch (e) {
    if (!signal.aborted) target.textContent = "读不出测量值：" + (e as Error).message;
  }
}
async function load(start: number) {
  const ticket = ++loaded;
  list.replaceChildren();
  offset = start;
  count.textContent = "正在读取档案…";
  pick("pages").hidden = true;
  const search = new URLSearchParams({
    status: "all",
    category: "实验记录",
    q: term,
    offset: String(start),
    limit: String(pageSize),
  });
  try {
    const data = await requestJSON<DocumentList>("/api/documents?" + search, {
      signal,
    });
    if (ticket !== loaded || signal.aborted) return;
    if (!data.documents.length && start > 0) {
      void load(0);
      return;
    }
    const end = start + data.documents.length;
    count.textContent = data.total
      ? "第 " + (start + 1) + "–" + end + " 份 · 共 " + data.total + " 份"
      : term
        ? "没有匹配的实验，请更换关键词。"
        : "保存第一份实验草稿后，即可在这里复用和比较。";
    for (const doc of data.documents) {
      const row = element("div", "archive-item"),
        label = element("label"),
        box = element("input");
      box.type = "checkbox";
      box.value = doc.id;
      box.dataset.version = String(doc.version);
      box.setAttribute("aria-label", doc.title);
      const description = element("span", "", doc.title);
      const state =
        doc.status === "draft"
          ? "草稿"
          : doc.hasUnpublishedChanges
            ? "有未发布修改"
            : "已发布";
      description.append(
        element("small", "", [doc.date, state, "v" + doc.version, savedTime(doc.updatedAt) + " 保存"].join(" · ")),
      );
      const summary = element("small", "archive-summary", "正在读取测量值…");
      description.append(summary);
      void summarize(doc.id, summary);
      description.append(element("small", "archive-version"));
      label.append(box, description);
      const edit = editLink(doc.id, "编辑 ↗");
      edit.setAttribute("aria-label", "编辑 " + doc.title);
      row.append(label, edit);
      list.append(row);
      box.addEventListener("change", () => void toggle(box));
    }
    syncBoxes();
    void checkSelected();
    pick("pages").hidden = data.total <= pageSize;
    prev.disabled = start === 0;
    next.disabled = end >= data.total;
  } catch (e) {
    if (ticket === loaded && !signal.aborted)
      count.textContent = (e as Error).message + " 点击查询重试。";
  }
}

function render() {
  const ref = reference.value;
  const entries = records();
  const container = pick("selected");
  const expanded = new Set(
    Array.from(container.querySelectorAll("details[open]"), (el) =>
      el.getAttribute("data-id"),
    ),
  );
  container.replaceChildren();
  reference.replaceChildren();
  const labels = entries.map((r, i) => {
    const letter = String.fromCharCode(65 + i);
    const name = letter + " · " + recordName(r, entries);
    reference.add(new Option(name, r.id));
    const row = element("div", "archive-row");
    const details = element("details");
    details.dataset.id = r.id;
    details.open = expanded.has(r.id);
    details.append(
      element("summary", "", name),
      element(
        "small",
        "",
        r.date +
          " · v" +
          r.version +
          " · " +
          (r.metrics[0].values.length - 1) +
          " 次复测",
      ),
      element("p", "", r.context || "未记录环境与变量。"),
      editLink(r.id, "查看原记录 ↗"),
    );
    const reuse = element("button", "", "复用");
    reuse.setAttribute("aria-label", "复用 " + r.title);
    reuse.onclick = () =>
      measurements.dispatchEvent(
        new CustomEvent("experiment:reuse", { detail: r }),
      );
    const remove = element("button", "", "移除");
    remove.setAttribute("aria-label", "移除 " + r.title);
    remove.onclick = () => {
      selected.delete(r.id);
      newest.delete(r.id);
      render();
      if (selected.size) reference.focus();
      else query.focus();
    };
    row.append(details, reuse, remove);
    container.append(row);
    const note = updateNote(r);
    if (note) container.append(note);
    return letter;
  });
  syncBoxes();
  pick("size").textContent = entries.length + " / " + maximumRecords;
  pick("empty").hidden = !!entries.length;
  pick("clear").hidden = !entries.length;
  pick("compare").hidden = !entries.length;
  if (selected.has(ref)) reference.value = ref;
  result.replaceChildren();
  status.replaceChildren();
  comparable = false;
  if (!entries.length) return;
  let shared = 0;
  const comparisons = compareRecords(entries, reference.value, method.value as Method);
  for (const { name, unit, points } of comparisons) {
    const figure = element("figure");
    figure.append(element("figcaption", "", name + " · " + unit));
    const maximum = Math.max(...points.map((p) => p?.value ?? 0)) || 1;
    if (
      points.some((p) => p?.change === "参照") &&
      points.filter(Boolean).length > 1
    )
      shared++;
    points.forEach((point, i) => {
      const row = element(
        "div",
        "archive-point" +
          (entries[i].id === reference.value ? " reference" : ""),
      );
      const bar = element("i");
      bar.style.width = ((point?.value ?? 0) / maximum) * 100 + "%";
      const value = element(
        "span",
        "",
        point ? displayValue(point.value) : "—",
      );
      if (point)
        value.title = String(point.value) + " · " + point.samples + " 次复测";
      row.append(
        element("span", "", labels[i]),
        bar,
        value,
        element("span", "", point?.change ?? "缺项"),
      );
      figure.append(row);
    });
    const others = comparisons.filter((row) => row.name === name && row.unit !== unit).map((row) => row.unit);
    if (others.length && points.some((point) => !point))
      figure.append(element("p", "archive-units", `缺项的记录里有同名指标，单位是 ${others.join("、")}。单位不同，没有换算，也没有放在一起比较。`));
    result.append(figure);
  }
  pick("hint").textContent =
    entries.length === 1
      ? "再选择一份记录即可对比。"
      : shared
        ? "与参照可比的指标共 " + shared + " 项。"
        : "没有与参照同名同单位的指标，请检查单位和大小写。";
  comparable = shared > 0;
  save.disabled = !comparable || saving || savedKey === key();
  if (savedKey === key()) {
    status.append("已保存分析草稿。", editLink(savedID, "继续编辑 →"));
  } else if (saving) status.textContent = "正在保存分析…";
}

function download(format: "csv" | "json") {
  const csv = format === "csv";
  const source = csv
    ? analysisCSV(records(), reference.value, method.value as Method)
    : JSON.stringify(
        {
          version: 1,
          reference: reference.value,
          method: method.value,
          records: records(),
        },
        null,
        2,
      );
  const link = element("a");
  const url = URL.createObjectURL(
    new Blob([source], {
      type: csv ? "text/csv;charset=utf-8" : "application/json",
    }),
  );
  link.href = url;
  link.download = "experiments-" + shanghaiToday() + "." + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
save.onclick = async () => {
  if (saving || save.disabled) return;
  const submitted = key();
  saving = save.disabled = true;
  status.textContent = "正在保存分析…";
  try {
    const draft = analysisDraft(
      records(),
      reference.value,
      method.value as Method,
      shanghaiToday(),
    );
    const doc = await requestJSON<DocumentDetail>("/api/documents", {
      ...jsonRequest("POST", draft),
      signal,
    });
    savedKey = submitted;
    savedID = doc.id;
    if (!signal.aborted) {
      status.replaceChildren(
        submitted === key() ? "已保存分析草稿。" : "已保存之前选择的分析。",
        editLink(doc.id, "继续编辑 →"),
      );
    }
  } catch (e) {
    if (!signal.aborted) status.textContent = (e as Error).message;
  } finally {
    saving = false;
    save.disabled = !comparable || savedKey === key();
  }
};
form.onsubmit = (e) => {
  e.preventDefault();
  error.textContent = "";
  term = query.value.trim();
  void load(0);
};
prev.onclick = () => void load(offset - pageSize);
next.onclick = () => void load(offset + pageSize);
pick("csv").onclick = () => download("csv");
pick("json").onclick = () => download("json");
pick("clear").onclick = () => {
  selected.clear();
  newest.clear();
  error.textContent = "";
  render();
};
reference.onchange = method.onchange = render;
measurements.addEventListener(
  "experiment:saved",
  () => {
    term = query.value = "";
    void load(0);
  },
  { signal },
);
document.addEventListener(
  "auth:clear",
  () => {
    lifetime.abort();
    selected.clear();
    section.replaceChildren();
    measurements.reset();
    measurements.dispatchEvent(new Event("input"));
  },
  { once: true },
);
void load(0);
