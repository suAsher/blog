import {
  ApiError,
  describeUnavailable,
  jsonRequest,
  requestJSON,
  unavailableDocuments,
  type DocumentList,
  type DocumentSummary,
  type UnavailableDocument,
} from "../../lib/documents";
import {
  emptyWorkspace,
  workspaceDocumentChoices,
  moveDocument,
  mergeWorkspace,
  removeDocument,
  resolveWorkspaceDocuments,
  validateWorkspace,
  type Workspace,
  type WorkspaceInput,
} from "../../lib/workspaces";
import { button, element, get } from "./dom";
import { renderCanvas } from "./canvas";
import { renderComparison, setComparisonDocuments } from "./comparison";

let workspaces: Workspace[] = [];
let documents: DocumentSummary[] = [];
let current: Workspace | undefined;
let draft: WorkspaceInput = emptyWorkspace();
let dirty = false,
  busy = false,
  ready = false;
let view = "path";
/** A question still in the input belongs to its own topic until it is added. */
const typed = new Map<string, string>();
const questionInput = () => get<HTMLInputElement>("ws-question");
const normal = (value: Workspace): Workspace => ({
  ...value,
  documentIds: value.documentIds || [],
  questions: value.questions || [],
  positions: value.positions || [],
});
const copy = (value: WorkspaceInput): WorkspaceInput => ({
  title: value.title,
  description: value.description,
  documentIds: [...value.documentIds],
  questions: value.questions.map((q) => ({ ...q })),
  positions: value.positions.map((p) => ({ ...p })),
});
const notice = (message: string, error = false) => {
  get("ws-status").textContent = message;
  get("ws-status").classList.toggle("is-error", error);
};
/** The topic was deleted elsewhere; the page only holds a copy of it. */
let gone = false;
function syncGone() {
  get("ws-gone").hidden = !gone;
  for (const id of ["ws-save", "ws-delete", "ws-discard"]) get(id).classList.toggle("is-gone", gone);
}
function markGone() {
  if (!current) return;
  gone = true;
  showUnavailable([]);
  get("ws-conflict").hidden = true;
  get("ws-delete-confirm").hidden = true;
  workspaces = workspaces.filter((workspace) => workspace.id !== current!.id);
  syncGone();
  renderList();
  notice("这个主题已在另一处删除，下面是本页留下的副本。", true);
}
const missing = (error: unknown) => error instanceof ApiError && error.status === 404;
/** Documents the last save was refused for. The topic itself is fine. */
let refused: UnavailableDocument[] = [];
function showUnavailable(items: UnavailableDocument[]) {
  refused = items;
  get("ws-unavailable").hidden = !items.length;
  if (!items.length) return;
  get("ws-unavailable-text").textContent =
    `${describeUnavailable(items, titleOf)}，不能加入阅读路径。主题本身还在，你的修改也都留在页面里。`;
  get("ws-unavailable-hint").hidden = !items.some((item) => item.state === "trash");
  get("ws-unavailable-drop").textContent = `移除这 ${items.length} 篇并保存`;
  notice("主题还没有保存：有资料已经失效。", true);
}
function changed() {
  if (refused.length) showUnavailable(refused.filter((item) => draft.documentIds.includes(item.id)));
  dirty = true;
  get("ws-discard").hidden = false;
  notice("有尚未保存的修改。");
}
function setBusy(value: boolean) {
  busy = value;
  get("ws-editor").inert = value;
  get<HTMLButtonElement>("ws-new").disabled = value || !ready;
  get("ws-list")
    .querySelectorAll("button")
    .forEach((button) => (button.disabled = value));
}
function canSwitch() {
  if (busy) return false;
  if (dirty) {
    notice("请先保存主题，或点击「放弃本地修改」后再切换。", true);
    return false;
  }
  return true;
}
function renderList() {
  get("ws-count").textContent = String(workspaces.length);
  get("ws-list").replaceChildren(
    ...(workspaces.length
      ? workspaces.map((workspace) => {
          const item = button("", () => {
            if (canSwitch()) open(workspace);
          });
          item.className = "ws-topic";
          item.setAttribute(
            "aria-current",
            current?.id === workspace.id ? "true" : "false",
          );
          item.append(
            element("strong", "", workspace.title),
            element(
              "small",
              "",
              `${workspace.documentIds.length} 篇文档 · ${workspace.questions.filter((q) => q.done).length}/${workspace.questions.length} 个问题`,
            ),
          );
          return item;
        })
      : [
          element(
            "p",
            "ws-list-empty",
            "还没有主题。给一个一直好奇的问题，留个位置。",
          ),
        ]),
  );
}
function open(workspace?: Workspace) {
  if (!get("ws-editor").hidden) typed.set(current?.id ?? "", questionInput().value);
  current = workspace && normal(workspace);
  questionInput().value = typed.get(current?.id ?? "") ?? "";
  draft = current ? copy(current) : emptyWorkspace();
  dirty = false;
  gone = false;
  showUnavailable([]);
  syncGone();
  get("ws-editor").hidden = false;
  get("ws-welcome").hidden = true;
  get<HTMLInputElement>("ws-title").value = draft.title;
  get<HTMLTextAreaElement>("ws-description").value = draft.description;
  get("ws-conflict").hidden = true;
  get("ws-delete-confirm").hidden = true;
  get("ws-delete").hidden = !current;
  get("ws-discard").hidden = true;
  const url = new URL(location.href);
  if (current) url.searchParams.set("id", current.id);
  else url.searchParams.delete("id");
  history.replaceState(null, "", url);
  renderList();
  renderContent();
  notice(
    current
      ? "已读取保存的主题。"
      : "给主题起个名字，再加入几篇值得一起读的文档。",
  );
}
function focusPathControl(
  id: string | undefined,
  preferred: "up" | "down" | "remove",
) {
  const row = get("ws-reading-path").querySelector<HTMLElement>(
    `[data-document-id="${id}"]`,
  );
  const control =
    row?.querySelector<HTMLButtonElement>(
      `[data-path-action="${preferred}"]:not(:disabled)`,
    ) || row?.querySelector<HTMLButtonElement>("button:not(:disabled)");
  if (control) control.focus();
  else get<HTMLInputElement>("ws-document-search").focus();
}
function renderPath() {
  get("ws-path-count").textContent = `${draft.documentIds.length} / 100`;
  const rows = resolveWorkspaceDocuments(draft.documentIds, documents);
  get("ws-reading-path").replaceChildren(
    ...(rows.length
      ? rows.map(({ id, document: doc, availability }, index) => {
          const row = element("li", "ws-path-item");
          row.dataset.documentId = id;
          row.append(
            element(
              "span",
              "ws-path-number",
              String(index + 1).padStart(2, "0"),
            ),
          );
          const text = element("div", "ws-path-copy");
          if (availability !== "unavailable" && doc) {
            const link = element("a", "", doc.title);
            link.href =
              availability === "draft"
                ? `/manage/?id=${encodeURIComponent(id)}`
                : `/articles/${encodeURIComponent(id)}/`;
            text.append(link);
          } else text.append(element("strong", "", "不可用的文档"));
          text.append(
            element(
              "small",
              `ws-badge is-${availability}`,
              availability === "draft"
                ? "草稿 · 在写作中打开，不参与正文对照"
                : availability === "published"
                  ? "已发布 · 阅读已发布版本"
                  : `不可用 · 引用保留 ${id.slice(0, 8)}`,
            ),
          );
          row.append(text);
          const controls = element("div", "ws-path-controls");
          const label = doc?.title || `不可用的文档 ${index + 1}`;
          const move = (direction: -1 | 1) => {
            draft = {
              ...draft,
              documentIds: moveDocument(draft.documentIds, id, direction),
            };
            changed();
            renderContent();
            focusPathControl(id, direction === -1 ? "up" : "down");
          };
          const up = button("↑", () => move(-1), `上移 ${label}`);
          up.dataset.pathAction = "up";
          up.disabled = index === 0;
          const down = button("↓", () => move(1), `下移 ${label}`);
          down.dataset.pathAction = "down";
          down.disabled = index === rows.length - 1;
          const remove = button(
            "移除",
            () => {
              draft = removeDocument(draft, id);
              changed();
              renderContent();
              focusPathControl(
                draft.documentIds[
                  Math.min(index, draft.documentIds.length - 1)
                ],
                "remove",
              );
            },
            `移除 ${label}`,
          );
          remove.dataset.pathAction = "remove";
          controls.append(up, down, remove);
          row.append(controls);
          return row;
        })
      : [
          element(
            "li",
            "ws-view-empty",
            "还没有阅读路径。从下面选一篇文章，开始这次探索。",
          ),
        ]),
  );
}
function renderPicker() {
  const query = get<HTMLInputElement>("ws-document-search")
    .value.trim()
    .toLocaleLowerCase();
  const available = documents.filter(
    (doc) =>
      doc.status !== "trash" &&
      !draft.documentIds.includes(doc.id) &&
      (!query || doc.title.toLocaleLowerCase().includes(query)),
  );
  get("ws-picker").replaceChildren(
    ...available.slice(0, 6).map((doc) => {
      const add = button(
        "",
        () => {
          if (draft.documentIds.length >= 100) {
            notice("一个主题最多加入 100 篇文档。", true);
            return;
          }
          draft = { ...draft, documentIds: [...draft.documentIds, doc.id] };
          changed();
          renderContent();
        },
        `加入 ${doc.title} ${doc.status === "draft" ? "草稿" : "已发布"}`,
      );
      add.className = "ws-picker-item";
      add.dataset.addDocument = doc.id;
      const plus = element("span", "", "＋");
      plus.setAttribute("aria-hidden", "true");
      add.append(
        element("span", "", doc.title),
        element(
          "small",
          `ws-badge is-${doc.status}`,
          doc.status === "draft" ? "草稿" : "已发布",
        ),
        plus,
      );
      return add;
    }),
  );
  if (!available.length)
    get("ws-picker").append(
      element(
        "p",
        "ws-picker-empty",
        query
          ? "没有匹配的可加入文档。"
          : "所有可用文档都已加入，或还没有文档。先到写作页创建一篇。",
      ),
    );
  else if (available.length > 6)
    get("ws-picker").append(
      element(
        "p",
        "ws-picker-empty",
        `显示前 6 篇，共 ${available.length} 篇。输入标题缩小范围。`,
      ),
    );
}
function renderQuestions() {
  get("ws-question-count").textContent =
    `${draft.questions.filter((q) => q.done).length} / ${draft.questions.length} 已完成`;
  get("ws-questions").replaceChildren(
    ...(draft.questions.length
      ? draft.questions.map((question, index) => {
          const row = element("li", "ws-question-item");
          const check = element("input");
          check.type = "checkbox";
          check.checked = question.done;
          check.setAttribute("aria-label", `完成 ${question.text}`);
          check.addEventListener("change", () => {
            draft = {
              ...draft,
              questions: draft.questions.map((q) =>
                q.id === question.id ? { ...q, done: check.checked } : q,
              ),
            };
            changed();
            get("ws-question-count").textContent =
              `${draft.questions.filter((q) => q.done).length} / ${draft.questions.length} 已完成`;
            row.classList.toggle("is-done", check.checked);
          });
          const text = element("input");
          text.type = "text";
          text.value = question.text;
          text.maxLength = 2000;
          text.setAttribute("aria-label", `问题 ${index + 1}`);
          text.addEventListener("input", () => {
            draft = {
              ...draft,
              questions: draft.questions.map((q) =>
                q.id === question.id ? { ...q, text: text.value } : q,
              ),
            };
            check.setAttribute("aria-label", `完成 ${text.value}`);
            changed();
          });
          row.classList.toggle("is-done", question.done);
          row.append(
            check,
            text,
            button(
              "×",
              () => {
                draft = {
                  ...draft,
                  questions: draft.questions.filter(
                    (q) => q.id !== question.id,
                  ),
                };
                changed();
                renderQuestions();
              },
              `移除问题 ${index + 1}`,
            ),
          );
          return row;
        })
      : [
          element(
            "li",
            "ws-question-empty",
            "还没有待探索的问题。把阅读时的疑惑记下来。",
          ),
        ]),
  );
}
/** Questions stay within reach while two articles or the map are open. */
function renderPeek(focus = -1) {
  const peek = get<HTMLDetailsElement>("ws-question-peek");
  peek.hidden = view === "path" || !draft.questions.length;
  get("ws-peek-count").textContent = `${draft.questions.filter((q) => q.done).length} / ${draft.questions.length}`;
  get("ws-peek-list").replaceChildren(
    ...draft.questions.map((question, index) => {
      const row = element("li");
      const label = element("label");
      const check = element("input");
      check.type = "checkbox";
      check.checked = question.done;
      check.addEventListener("change", () => {
        draft = {
          ...draft,
          questions: draft.questions.map((q) => (q.id === question.id ? { ...q, done: check.checked } : q)),
        };
        changed();
        renderQuestions();
        renderPeek(index);
      });
      label.append(check, element("span", "", question.text));
      row.append(label);
      return row;
    }),
  );
  if (focus >= 0) get("ws-peek-list").querySelectorAll("input")[focus]?.focus();
}
function setWide(wide: boolean) {
  document.querySelector(".ws-page")!.classList.toggle("is-wide", wide);
  const toggle = get<HTMLButtonElement>("ws-compare-wide");
  toggle.setAttribute("aria-pressed", String(wide));
  toggle.textContent = wide ? "收起两栏" : "展开两栏";
}
function renderContent() {
  renderPeek();
  renderPath();
  renderPicker();
  renderQuestions();
  setComparisonDocuments(
    resolveWorkspaceDocuments(draft.documentIds, documents).flatMap((ref) =>
      ref.document ? [ref.document] : [],
    ),
    current?.id,
  );
  if (view === "compare") void renderComparison();
  if (view === "canvas")
    renderCanvas(draft, documents, (position) => {
      draft = {
        ...draft,
        positions: [
          ...draft.positions.filter((p) => p.id !== position.id),
          position,
        ],
      };
      changed();
    }, (title) => notice(`这张卡片和「${title}」叠在一起了，再移动一点就能都看见。`));
}
function setView(next: string) {
  view = next;
  if (view !== "compare") setWide(false);
  document
    .querySelectorAll<HTMLButtonElement>("[data-ws-view]")
    .forEach((tab) => {
      const active = tab.dataset.wsView === view;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      get(`ws-view-${tab.dataset.wsView}`).hidden = !active;
    });
  renderContent();
}
/** Takes the typed question into the list; false when it does not fit. */
function addTypedQuestion() {
  const text = questionInput().value.trim();
  if (!text) return true;
  if (draft.questions.length >= 50) {
    notice("一个主题最多保存 50 个问题。", true);
    return false;
  }
  draft = {
    ...draft,
    questions: [...draft.questions, { id: crypto.randomUUID(), text, done: false }],
  };
  questionInput().value = "";
  changed();
  renderQuestions();
  renderPeek();
  return true;
}
async function save() {
  if (busy) return;
  const included = Boolean(questionInput().value.trim());
  // Saving with a question still in the input means that question too.
  if (!addTypedQuestion()) return;
  const issue = validateWorkspace(draft);
  if (issue) {
    notice(issue, true);
    return;
  }
  setBusy(true);
  showUnavailable([]);
  notice("正在保存主题…");
  const incoming: string[] = [];
  try {
    const send = async () => normal(
      await requestJSON<Workspace>(
        current ? `/api/workspaces/${current.id}` : "/api/workspaces",
        jsonRequest(current ? "PUT" : "POST", {
          ...copy(draft),
          ...(current ? { version: current.version } : {}),
        }),
      ),
    );
    let saved: Workspace | undefined;
    // Changes that do not touch each other are combined; the rest is asked about.
    for (let attempt = 0; !saved; attempt++) {
      try {
        saved = await send();
      } catch (error) {
        if (!current || attempt >= 3 || !(error instanceof ApiError) || error.status !== 409) throw error;
        const latest = normal(await requestJSON<Workspace>(`/api/workspaces/${current.id}`));
        const result = mergeWorkspace(current, draft, latest, titleOf);
        const limit = validateWorkspace(result.merged);
        if (result.overlaps.length || limit) {
          showConflict(limit ? [...result.overlaps, `两边合在一起后：${limit}`] : result.overlaps, Boolean(limit));
          return;
        }
        incoming.push(...result.incoming);
        useMerged(result.merged, latest);
      }
    }
    workspaces = [saved, ...workspaces.filter((w) => w.id !== saved.id)];
    typed.delete("");
    open(saved);
    const merged = incoming.length ? `同时保留了另一处的修改：${incoming.join("；")}。` : "";
    notice((included
      ? "主题已保存，输入框里的问题也加进了清单。"
      : "主题已保存，阅读路径与问题已同步。") + merged);
  } catch (error) {
    const items = unavailableDocuments(error);
    if (items.length) showUnavailable(items);
    else if (current && missing(error) && await topicGone(current.id)) markGone();
    else
      notice(
        error instanceof Error
          ? error.message
          : "主题暂时无法保存，编辑仍保留在页面中。",
        true,
      );
  } finally {
    setBusy(false);
  }
}
/** Only the topic's own address can say that the topic is gone. */
const topicGone = (id: string) => requestJSON(`/api/workspaces/${id}`).then(() => false, missing);
const titleOf = (id: string) => documents.find((doc) => doc.id === id)?.title || "一篇文档";
/** Show the combined version at once: if the save after it fails, the page must not lag behind. */
function useMerged(merged: WorkspaceInput, latest: Workspace) {
  draft = merged;
  current = latest;
  get<HTMLInputElement>("ws-title").value = draft.title;
  get<HTMLTextAreaElement>("ws-description").value = draft.description;
  renderContent();
}
function showConflict(lines: string[], blocked = false) {
  get("ws-conflict-list").replaceChildren(...lines.map((line) => element("li", "", line)));
  get("ws-conflict").hidden = false;
  get<HTMLButtonElement>("ws-reapply").disabled = blocked;
  notice("另一处改过同样的内容，还没有保存。请看下面列出的几处。", true);
}
async function recover(reapply: boolean) {
  if (!current || busy) return;
  setBusy(true);
  try {
    const latest = normal(
      await requestJSON<Workspace>(`/api/workspaces/${current.id}`),
    );
    if (reapply) {
      useMerged(mergeWorkspace(current, draft, latest, titleOf).merged, latest);
      get("ws-conflict").hidden = true;
      setBusy(false);
      await save();
    } else {
      workspaces = workspaces.map((w) => (w.id === latest.id ? latest : w));
      open(latest);
      notice("已放弃本地编辑，并读取最新版本。");
    }
  } catch (error) {
    if (missing(error)) markGone();
    else notice(
      error instanceof Error
        ? error.message
        : "无法读取最新主题，本地编辑仍保留。",
      true,
    );
  } finally {
    setBusy(false);
  }
}
async function deleteCurrent() {
  if (!current || busy) return;
  setBusy(true);
  try {
    await requestJSON(
      `/api/workspaces/${current.id}`,
      jsonRequest("DELETE", { version: current.version }),
    );
    workspaces = workspaces.filter((w) => w.id !== current!.id);
    typed.delete(current.id);
    questionInput().value = "";
    current = undefined;
    dirty = false;
    get("ws-editor").hidden = true;
    get("ws-welcome").hidden = false;
    history.replaceState(null, "", "/workspaces/");
    renderList();
    notice("主题已删除。文档仍保留在知识空间。");
  } catch (error) {
    get("ws-delete-confirm").hidden = true;
    if (missing(error)) markGone();
    else if (error instanceof ApiError && error.status === 409) {
      showConflict(["删除没有执行：另一处在这之后有新的修改，请先读取最新版本再决定。"], true);
      notice("主题已在另一处更新。删除未执行，请先读取最新版本。", true);
    } else
      notice(
        error instanceof Error ? error.message : "删除暂时没有完成。",
        true,
      );
  } finally {
    setBusy(false);
  }
}
async function load() {
  ready = false;
  setBusy(true);
  get("ws-retry").hidden = true;
  notice("正在读取主题与文档…");
  try {
    const [result, docs] = await Promise.all([
      requestJSON<{ workspaces: Workspace[] }>("/api/workspaces"),
      loadDocuments(),
    ]);
    workspaces = result.workspaces.map(normal);
    documents = docs;
    ready = true;
    renderList();
    const wanted = new URL(location.href).searchParams.get("id");
    const selected = wanted
      ? workspaces.find((w) => w.id === wanted)
      : workspaces[0];
    if (selected) open(selected);
    else {
      get("ws-welcome").hidden = false;
      notice(
        wanted
          ? "这个主题当前不可用。可以从左侧选择其他主题。"
          : "空间准备好了。从一个问题，开始一个主题。",
      );
    }
  } catch (error) {
    notice(
      error instanceof Error ? error.message : "主题暂时无法读取，请稍后再试。",
      true,
    );
    if (!workspaces.length) get("ws-list").replaceChildren(element("p", "ws-list-empty", "主题没有读取成功，已保存的内容不受影响。"));
    get("ws-retry").hidden = false;
  } finally {
    setBusy(false);
  }
}
async function loadDocuments(): Promise<DocumentSummary[]> {
  const [live, published] = await Promise.all([
    loadDocumentStatus("all"),
    loadDocumentStatus("published"),
  ]);
  return workspaceDocumentChoices(live, published);
}
async function loadDocumentStatus(
  status: "all" | "published",
): Promise<DocumentSummary[]> {
  const result: DocumentSummary[] = [];
  for (let offset = 0; ;) {
    const page = await requestJSON<DocumentList>(
      `/api/documents?status=${status}&limit=1000&offset=${offset}`,
    );
    result.push(...page.documents);
    offset += page.documents.length;
    if (!page.documents.length || offset >= page.total) return result;
  }
}
get("ws-new").addEventListener("click", () => {
  if (ready && canSwitch()) {
    open();
    get<HTMLInputElement>("ws-title").focus();
  }
});
get("ws-retry").addEventListener("click", () => void load());
get("ws-save").addEventListener("click", () => void save());
get("ws-discard").addEventListener("click", () => {
  if (busy) return;
  questionInput().value = "";
  open(current);
});
get("ws-title").addEventListener("input", () => {
  draft = { ...draft, title: get<HTMLInputElement>("ws-title").value };
  changed();
});
get("ws-description").addEventListener("input", () => {
  draft = {
    ...draft,
    description: get<HTMLTextAreaElement>("ws-description").value,
  };
  changed();
});
get("ws-document-search").addEventListener("input", renderPicker);
get("ws-question-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (questionInput().value.trim()) addTypedQuestion();
  else questionInput().focus();
});
get("ws-compare-wide").addEventListener("click", () => setWide(!document.querySelector(".ws-page.is-wide")));
get("ws-canvas-tidy").addEventListener("click", () => {
  if (!draft.documentIds.length) return;
  draft = { ...draft, positions: [] };
  changed();
  renderContent();
  notice("已按阅读顺序排好，点击「保存主题」保留。");
});
get("ws-unavailable-drop").addEventListener("click", () => {
  if (busy) return;
  const ids = refused.map((item) => item.id);
  draft = ids.reduce(removeDocument, draft);
  documents = documents.filter((doc) => !ids.includes(doc.id));
  dirty = true;
  renderContent();
  void save();
});
get("ws-gone-save").addEventListener("click", () => {
  if (busy) return;
  current = undefined;
  gone = false;
  syncGone();
  dirty = true;
  void save();
});
get("ws-gone-copy").addEventListener("click", async () => {
  const text = [draft.title, draft.description, ...draft.questions.map((q) => `- [${q.done ? "x" : " "}] ${q.text}`)]
    .filter((line) => line.trim()).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    notice("已复制标题、说明和问题。");
  } catch {
    notice("浏览器没有允许复制，请直接选中文字。", true);
  }
});
get("ws-gone-close").addEventListener("click", () => {
  if (dirty && !confirm("副本里还有没保存过的修改，关闭后无法找回。确定关闭吗？")) return;
  dirty = false;
  questionInput().value = "";
  typed.delete(current?.id ?? "");
  current = undefined;
  gone = false;
  syncGone();
  get("ws-editor").hidden = true;
  get("ws-welcome").hidden = false;
  history.replaceState(null, "", "/workspaces/");
  renderList();
  notice("副本已关闭。可以从左侧选择其他主题。");
});
let checkedAt = 0;
/** Coming back to an idle tab: follow what happened to this topic meanwhile. */
async function checkCurrent() {
  const shown = current;
  if (!shown || busy || gone || document.hidden || Date.now() - checkedAt < 2000) return;
  checkedAt = Date.now();
  try {
    const latest = normal(await requestJSON<Workspace>(`/api/workspaces/${shown.id}`));
    if (current !== shown || busy || latest.version === shown.version) return;
    workspaces = workspaces.map((workspace) => (workspace.id === latest.id ? latest : workspace));
    // Unsaved edits stay; saving combines them with the newer version.
    if (dirty) return renderList();
    open(latest);
    notice("这个主题在另一处有更新，已换成最新版本。");
  } catch (error) {
    if (current === shown && missing(error)) markGone();
  }
}
window.addEventListener("focus", () => void checkCurrent());
document.addEventListener("visibilitychange", () => void checkCurrent());
get("ws-reload").addEventListener("click", () => void recover(false));
get("ws-reapply").addEventListener("click", () => void recover(true));
get("ws-delete").addEventListener("click", () => {
  get("ws-delete-confirm").hidden = false;
});
get("ws-delete-no").addEventListener("click", () => {
  get("ws-delete-confirm").hidden = true;
});
get("ws-delete-yes").addEventListener("click", () => void deleteCurrent());
const tabs = [
  ...document.querySelectorAll<HTMLButtonElement>("[data-ws-view]"),
];
tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => setView(tab.dataset.wsView!));
  tab.addEventListener("keydown", (event) => {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    setView(tabs[next].dataset.wsView!);
    tabs[next].focus();
  });
});
window.addEventListener("beforeunload", (event) => {
  const waiting = questionInput().value.trim() ||
    [...typed].some(([id, text]) => id !== (current?.id ?? "") && text.trim());
  if (dirty || waiting) {
    event.preventDefault();
  }
});
void load();
