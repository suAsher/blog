import { ApiError, describeUnavailable, unavailableDocuments } from "../../lib/documents";
import {
  inboxQuery,
  inboxStages,
  loadInbox,
  readInboxFilter,
  readInboxOffset,
  saveInboxViews,
  selectInboxIds,
  updateInboxStage,
  validateInboxView,
  type InboxData,
  type InboxFilter,
  type InboxStage,
  type InboxView,
  type InboxViewName,
} from "../../lib/inbox";
import { get } from "../workspaces/dom";
import {
  renderInboxDocuments,
  renderInboxFilters,
  renderInboxViews,
} from "./render";

let filter = readInboxFilter(new URLSearchParams(location.search));
let offset = readInboxOffset(new URLSearchParams(location.search));
let data: InboxData | undefined;
let selected: string[] = [];
let busy = false;
let conflicted = false;
let loaded = false;
/** Titles of everything seen, so a selection outside the current list can be named. */
const titles = new Map<string, string>();
const visibleSelection = () =>
  selected.filter((id) => data?.documents.some((doc) => doc.id === id));
const hiddenSelection = () => {
  const visible = visibleSelection();
  return selected.filter((id) => !visible.includes(id));
};
/** Selected documents that cannot be updated now, as the server last described them. */
const unavailable = new Map<string, "trash" | "deleted">();
const unavailableSelection = () => selected.filter((id) => unavailable.has(id));
/** Whether the last batch was refused, or the page noticed before one was sent. */
let refused = false;
function learnStates(states: InboxData["selected"] = []) {
  for (const { id, title, state } of states) {
    if (title) titles.set(id, title);
    if (state === "available") unavailable.delete(id);
    else unavailable.set(id, state);
  }
}
const titleOf = (id: string) => titles.get(id) || "标题未知的资料";

function status(message: string) {
  get("inbox-status").textContent = message;
}

function syncControls() {
  const unavailable = busy || !loaded;
  document
    .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
      "#inbox-filter-form input, #inbox-filter-form select, #inbox-filter-form button, " +
        "#inbox-tabs button, #inbox-saved-views button, #inbox-view-form input",
    )
    .forEach((control) => {
      control.disabled = busy;
    });
  document
    .querySelectorAll<HTMLInputElement>("#inbox-results input")
    .forEach((control) => {
      control.disabled = unavailable;
    });
  const pageSelection = get<HTMLInputElement>("inbox-select-page");
  const count =
    data?.documents.filter((doc) => selected.includes(doc.id)).length || 0;
  pageSelection.checked = Boolean(count && count === data?.documents.length);
  pageSelection.indeterminate =
    count > 0 && count < (data?.documents.length || 0);
  pageSelection.disabled = unavailable || !data?.documents.length;
  get<HTMLButtonElement>("inbox-apply").disabled =
    unavailable || conflicted || !selected.length;
  get<HTMLButtonElement>("inbox-clear-selection").disabled =
    busy || !selected.length;
  get<HTMLButtonElement>("inbox-save-view").disabled =
    unavailable || conflicted;
  document
    .querySelectorAll<HTMLButtonElement>("[data-delete-view]")
    .forEach((control) => {
      control.disabled = unavailable || conflicted;
    });
  get<HTMLSelectElement>("inbox-stage").disabled = busy;
  get<HTMLButtonElement>("inbox-previous").disabled =
    unavailable || offset === 0;
  get<HTMLButtonElement>("inbox-next").disabled =
    unavailable || offset + 50 >= (data?.total || 0);
  get<HTMLButtonElement>("inbox-conflict-reload").disabled = busy;
  get<HTMLButtonElement>("inbox-retry").disabled = busy;
  syncHiddenSelection(unavailable);
  get("inbox-results").setAttribute("aria-busy", String(busy));
}

/** What a batch would change has to be visible before it is pressed. */
function syncHiddenSelection(locked: boolean) {
  syncUnavailable();
  const hidden = hiddenSelection(), visible = selected.length - hidden.length;
  get("inbox-selected-count").textContent = !selected.length
    ? "尚未选择资料"
    : hidden.length
      ? `已选择 ${selected.length} 篇：当前列表里 ${visible} 篇，不在列表里 ${hidden.length} 篇`
      : `已选择 ${selected.length} 篇`;
  const details = get<HTMLDetailsElement>("inbox-hidden");
  details.hidden = !hidden.length;
  if (!hidden.length) details.open = false;
  get("inbox-hidden-summary").textContent = `核对不在列表里的 ${hidden.length} 篇`;
  get("inbox-hidden-list").replaceChildren(
    ...hidden.map((id) => {
      const row = document.createElement("li");
      const name = document.createElement("span");
      const state = unavailable.get(id);
      name.textContent = titleOf(id) + (state === "trash" ? "（在垃圾箱里，恢复后才能整理）" : state ? "（已永久删除）" : "");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "quiet-link";
      remove.textContent = "取消选择";
      remove.disabled = busy;
      remove.setAttribute("aria-label", `取消选择：${titleOf(id)}`);
      remove.addEventListener("click", () => {
        selected = selectInboxIds(selected, [id], false);
        syncControls();
        get(hiddenSelection().length ? "inbox-hidden-summary" : "inbox-stage").focus();
      });
      row.append(name, remove);
      return row;
    }),
  );
  const all = get<HTMLButtonElement>("inbox-apply"), only = get<HTMLButtonElement>("inbox-apply-visible");
  all.textContent = hidden.length ? `更新全部 ${selected.length} 篇…` : "更新所选进度";
  all.classList.toggle("button-primary", !hidden.length);
  only.hidden = !hidden.length || !visible;
  only.textContent = `只更新列表里的 ${visible} 篇`;
  only.disabled = locked || conflicted;
  if (unavailableSelection().length) all.disabled = true;
}
/** Say next to the buttons which items block the batch, and offer the way out. */
function syncUnavailable() {
  const blocked = unavailableSelection();
  get("inbox-unavailable").hidden = !blocked.length;
  if (!blocked.length) {
    refused = false;
    return;
  }
  const items = blocked.map((id) => ({ id, state: unavailable.get(id)! }));
  const trashed = items.filter((item) => item.state === "trash").length;
  get("inbox-unavailable-text").textContent =
    `${refused ? "没有更新任何一篇：" : "现在不能更新："}${describeUnavailable(items, titleOf)}${trashed === items.length ? "，要整理请先恢复，回到这里会自动可用" : trashed ? "。垃圾箱里的恢复后会自动可用" : ""}。`;
  get("inbox-drop-unavailable").textContent = `取消选择这 ${blocked.length} 篇，保留其余`;
}

function updateURL() {
  const params = new URLSearchParams(inboxQuery(filter, offset));
  if (!offset) params.delete("offset");
  params.delete("limit");
  for (const [key, value] of [...params]) if (!value) params.delete(key);
  history.replaceState(null, "", `/inbox/?${params}`);
}

function render() {
  if (!data) return;
  for (const doc of data.documents) {
    titles.set(doc.id, doc.title);
    unavailable.delete(doc.id); // Listed again, so it has been restored.
  }
  renderInboxFilters(data, filter);
  renderInboxViews(
    data.views,
    (view) => {
      if (busy) return;
      filter = { ...view.filter };
      offset = 0;
      updateURL();
      void refresh();
    },
    (id) => {
      void deleteView(id);
    },
  );
  renderInboxDocuments(data.documents, selected, (id, checked) => {
    selected = selectInboxIds(selected, [id], checked);
    if (checked && !selected.includes(id)) {
      status("每次最多选择 100 篇，请先完成这一批整理。");
      render();
    }
    syncControls();
  });
  get("inbox-count").textContent = `${data.total} 篇资料`;
  get("inbox-empty").hidden = data.documents.length > 0;
  get("inbox-page-number").textContent = data.total
    ? `${Math.floor(offset / 50) + 1} / ${Math.ceil(data.total / 50)}`
    : "0 / 0";
  syncControls();
}

async function refresh(message = "") {
  if (busy) return;
  busy = true;
  loaded = false;
  get("inbox-retry").hidden = true;
  status("正在读取资料…");
  syncControls();
  try {
    data = await loadInbox(filter, offset, selected);
    if (data.total > 0 && offset >= data.total) {
      offset = Math.floor((data.total - 1) / 50) * 50;
      data = await loadInbox(filter, offset, selected);
    }
    learnStates(data.selected);
    conflicted = false;
    loaded = true;
    get("inbox-conflict-reload").hidden = true;
    updateURL();
    render();
    status(message || `已读取 ${data.total} 篇资料。整理记录随账号保存。`);
  } catch (error) {
    status(error instanceof Error ? error.message : "资料读取失败，请重试。");
    get("inbox-retry").hidden = false;
  } finally {
    busy = false;
    syncControls();
  }
}

function writeFailure(error: unknown) {
  const gone = unavailableDocuments(error);
  if (gone.length) {
    refused = true;
    for (const { id, state } of gone) unavailable.set(id, state);
    syncControls();
    status("整理进度没有保存，原因写在上方的批量整理里。");
    get("inbox-drop-unavailable").focus();
    get("inbox-batch").scrollIntoView({ block: "nearest", behavior: "instant" });
    return;
  }
  conflicted = error instanceof ApiError && error.status === 409;
  get("inbox-conflict-reload").hidden = !conflicted;
  status(
    conflicted
      ? "其他页面已更新整理记录。所选资料与筛选仍保留；读取最新状态后，请检查并再次点击保存。"
      : `${error instanceof Error ? error.message : "保存未完成。"} 所选资料和筛选仍保留，可再次提交。`,
  );
}

async function saveStage(onlyVisible = false) {
  if (busy || conflicted || !data || !loaded) return;
  const hidden = hiddenSelection();
  const targets = onlyVisible ? visibleSelection() : [...selected];
  if (!targets.length) return;
  const stage = get<HTMLSelectElement>("inbox-stage").value as InboxStage;
  // Look once more before asking to confirm titles that may be gone by now. Only the
  // state of the ticked items is taken over; a newer list still counts as a conflict.
  busy = true;
  syncControls();
  try {
    learnStates((await loadInbox(filter, offset, targets)).selected);
  } catch {
    /* The server checks every item again when the batch arrives. */
  }
  busy = false;
  syncControls();
  if (targets.some((id) => unavailable.has(id))) {
    status("整理进度没有提交，原因写在上方的批量整理里。");
    get("inbox-drop-unavailable").focus();
    get("inbox-batch").scrollIntoView({ block: "nearest", behavior: "instant" });
    return;
  }
  if (!onlyVisible && hidden.length) {
    const named = hidden.slice(0, 8).map((id) => `· ${titleOf(id)}`).join("\n");
    const more = hidden.length > 8 ? `\n· 另外 ${hidden.length - 8} 篇` : "";
    if (!confirm(`将 ${targets.length} 篇改为「${inboxStages[stage]}」，其中 ${hidden.length} 篇不在当前列表里：\n${named}${more}\n\n确定一起更新吗？`)) return;
  }
  busy = true;
  syncControls();
  status("正在保存整理进度…");
  try {
    await updateInboxStage(
      data.version,
      targets,
      stage,
    );
    selected = selected.filter((id) => !targets.includes(id));
    busy = false;
    await refresh(`整理进度已保存：${targets.length} 篇改为「${inboxStages[stage]}」。正文和发布状态保持原样。`);
  } catch (error) {
    writeFailure(error);
  } finally {
    busy = false;
    syncControls();
  }
}

async function persistViews(
  views: InboxView[],
  message: string,
  clearName = false,
) {
  if (busy || conflicted || !data || !loaded) return;
  busy = true;
  syncControls();
  status("正在保存筛选视图…");
  try {
    await saveInboxViews(data.version, views);
    if (clearName) get<HTMLInputElement>("inbox-view-name").value = "";
    busy = false;
    await refresh(message);
  } catch (error) {
    writeFailure(error);
  } finally {
    busy = false;
    syncControls();
  }
}

async function saveView() {
  if (!data) return;
  if (data.views.length >= 12) {
    status("最多保存 12 个筛选视图，请先删除不再使用的视图。");
    return;
  }
  const view: InboxView = {
    id: crypto.randomUUID(),
    name: get<HTMLInputElement>("inbox-view-name").value.trim(),
    filter: { ...filter },
  };
  const error = validateInboxView(view);
  if (error) {
    status(error);
    return;
  }
  await persistViews(
    [...data.views, view],
    "筛选视图已保存，可在其他设备继续使用。",
    true,
  );
}

async function deleteView(id: string) {
  if (!data) return;
  await persistViews(
    data.views.filter((view) => view.id !== id),
    "筛选视图已删除，资料继续保留。",
  );
}

function selectFilter(next: InboxFilter) {
  if (busy) return;
  filter = next;
  offset = 0;
  updateURL();
  void refresh();
}

get("inbox-filter-form").addEventListener("submit", (event) => {
  event.preventDefault();
  selectFilter({
    ...filter,
    q: get<HTMLInputElement>("inbox-search").value.trim(),
    tag: get<HTMLSelectElement>("inbox-tag").value,
    routeId: get<HTMLSelectElement>("inbox-route").value,
  });
});
document
  .querySelectorAll<HTMLButtonElement>("#inbox-tabs [data-view]")
  .forEach((tab) => {
    tab.addEventListener("click", () =>
      selectFilter({ ...filter, view: tab.dataset.view as InboxViewName }),
    );
  });
get("inbox-view-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void saveView();
});
get("inbox-apply").addEventListener("click", () => {
  void saveStage();
});
get("inbox-drop-unavailable").addEventListener("click", () => {
  selected = selected.filter((id) => !unavailable.has(id));
  render();
  status(selected.length ? `已取消失效的资料，还选着 ${selected.length} 篇。` : "已取消失效的资料。");
  get(selected.length ? "inbox-apply" : "inbox-search").focus();
});
get("inbox-apply-visible").addEventListener("click", () => {
  void saveStage(true);
});
get("inbox-select-page").addEventListener("change", (event) => {
  const checked = (event.target as HTMLInputElement).checked;
  selected = selectInboxIds(
    selected,
    data?.documents.map((doc) => doc.id) || [],
    checked,
  );
  render();
  if (checked && data?.documents.some((doc) => !selected.includes(doc.id)))
    status("最多选择 100 篇，已保留先选中的资料。");
});
get("inbox-clear-selection").addEventListener("click", () => {
  selected = [];
  render();
});
get("inbox-clear-filter").addEventListener("click", () =>
  selectFilter({ view: "all", q: "", tag: "", routeId: "" }),
);
get("inbox-previous").addEventListener("click", () => {
  if (!busy) {
    offset = Math.max(0, offset - 50);
    void refresh();
  }
});
get("inbox-next").addEventListener("click", () => {
  if (!busy) {
    offset += 50;
    void refresh();
  }
});
get("inbox-retry").addEventListener("click", () => {
  void refresh();
});
get("inbox-conflict-reload").addEventListener("click", () => {
  void refresh("已读取最新状态，选择仍保留。请检查后再次提交。");
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void refresh();
});
let checkedAt = 0;
/** Coming back to an idle tab: titles, stages and ticked items may have changed elsewhere. */
async function checkAgain() {
  if (busy || conflicted || !loaded || document.hidden || Date.now() - checkedAt < 2000) return;
  checkedAt = Date.now();
  const before = data, asked = [...selected], view = JSON.stringify([filter, offset]);
  try {
    const latest = await loadInbox(filter, offset, asked);
    if (busy || data !== before || view !== JSON.stringify([filter, offset])) return;
    learnStates(latest.selected);
    const { selected: _now, ...shown } = latest;
    const { selected: _then, ...known } = before!;
    if (JSON.stringify(shown) === JSON.stringify(known)) return syncControls();
    // Drawing the list again resets the filter fields; what is being typed there stays.
    const fields = ["inbox-search", "inbox-tag", "inbox-route"].map((id) => get<HTMLInputElement | HTMLSelectElement>(id));
    const values = fields.map((field) => field.value);
    const focused = document.activeElement?.closest<HTMLElement>(".inbox-item")?.dataset.id;
    data = latest;
    render();
    fields.forEach((field, index) => { field.value = values[index]; });
    if (focused) document.querySelector<HTMLElement>(`.inbox-item[data-id="${focused}"] input`)?.focus({ preventScroll: true });
    status("另一处有更新，列表已换成最新状态。勾选仍保留。");
  } catch {
    /* The list stays as it was; the next action reports a lost connection. */
  }
}
window.addEventListener("focus", () => void checkAgain());
document.addEventListener("visibilitychange", () => void checkAgain());
get<HTMLInputElement>("inbox-search").value = filter.q;
void refresh();
