import {
  formatBytes,
  jsonRequest,
  requestJSON,
  type DocumentDetail,
  type DocumentList,
  type DocumentSummary,
  type Quota,
} from "../../lib/documents";
import { resultExcerpt } from "../../lib/search-preview";
import { displayMatches } from "../search-highlight";
import { DocumentEditor, errorMessage, today } from "./editor";
import { DocumentImporter } from "./import";
import { RevisionDialogs } from "./history";
import { setupWritingTemplates } from "./templates";
import {
  writingTemplateDraft,
  type WritingTemplateKind,
} from "../../lib/writing-templates";
import type { SavedImportReport } from "../../lib/import-inbox";
import {
  draftTemplate,
  manageIntent,
  type DraftTemplate,
} from "../../lib/writing-tools";

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
let status = "all";
let query = "";
let documents: DocumentSummary[] = [];
let total = 0;
let listVersion = 0;
let busy = false;
let searchTimer: ReturnType<typeof setTimeout>;
let refreshTimer: ReturnType<typeof setTimeout>;

function notice(message: string, error = false) {
  const area = element("workspace-notice");
  area.hidden = !message;
  area.textContent = message;
  area.classList.toggle("is-error", error);
}
function quota(value: Quota) {
  const usable = Math.max(0, value.freeBytes - value.reserveBytes);
  element("storage-status").textContent =
    `内容已用 ${formatBytes(value.usedBytes)} · 可继续写入约 ${formatBytes(usable)}`;
  element("storage-status").title =
    `服务器可用 ${formatBytes(value.freeBytes)}，安全预留 ${formatBytes(value.reserveBytes)}。单批上传最多 ${formatBytes(value.maxUploadBytes)}。`;
}
const editor = new DocumentEditor({
  saved: (doc) => {
    documents = documents.map((item) => (item.id === doc.id ? doc : item));
    renderList();
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void loadList(), 700);
  },
  gone: (id) => {
    documents = documents.filter((item) => item.id !== id);
    void loadList();
  },
  quota,
  notice,
});
// A failed split module needs a fresh document module map. Complete the existing
// serialized save/upload chain before allowing that explicit recovery action.
document.addEventListener("content:before-reload", (event) => {
  const detail = (
    event as CustomEvent<{ waitUntil(task: Promise<boolean>): void }>
  ).detail;
  if (typeof detail?.waitUntil === "function") detail.waitUntil(editor.flush());
});
const revisions = new RevisionDialogs();
const importer = new DocumentImporter({
  quota,
  openDocument: selectDocument,
  imported: async (result: SavedImportReport) => {
    status = "draft";
    query = "";
    element<HTMLInputElement>("manage-search").value = "";
    syncTabs();
    await loadList();
    const affected = result.imported[0] || result.updated?.[0];
    if (affected && editor.current?.id === affected.id) {
      const doc = await requestJSON<DocumentDetail>(
        `/api/documents/${encodeURIComponent(affected.id)}`,
      );
      editor.open(doc);
    } else if (affected) await selectDocument(affected.id);
  },
});

function syncTabs() {
  document
    .querySelectorAll<HTMLButtonElement>("[data-status]")
    .forEach((button) => {
      const active = button.dataset.status === status;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
}
function renderList() {
  const area = element("document-list");
  area.replaceChildren();
  documents.forEach((doc) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "document-list-item";
    button.dataset.documentId = doc.id;
    button.classList.toggle("active", editor.current?.id === doc.id);
    button.setAttribute(
      "aria-current",
      editor.current?.id === doc.id ? "true" : "false",
    );
    const title = document.createElement("strong");
    displayMatches(title, doc.title, query);
    const meta = document.createElement("span");
    meta.className = "document-list-meta";
    const state = document.createElement("span");
    state.className = "document-list-state";
    state.textContent =
      doc.status === "published"
        ? "已发布"
        : doc.status === "trash"
          ? "垃圾箱"
          : "草稿";
    const time = document.createElement("span");
    time.textContent = doc.updatedAt
      ? new Date(doc.updatedAt).toLocaleDateString("zh-CN", {
          month: "2-digit",
          day: "2-digit",
        })
      : doc.date;
    meta.append(state, time);
    if (doc.hasUnpublishedChanges) {
      const changed = document.createElement("span");
      changed.className = "unpublished-dot";
      changed.title = "工作副本有未发布的修改";
      meta.append(changed);
    }
    button.append(title);
    if (query && doc.body) {
      const preview = document.createElement("span");
      preview.className = "document-list-hit";
      displayMatches(preview, resultExcerpt(doc, query), query);
      button.append(preview);
    }
    button.append(meta);
    button.addEventListener("click", () => void selectDocument(doc.id));
    area.append(button);
  });
  if (!documents.length) {
    const hint = document.createElement("p");
    hint.className = "list-hint";
    hint.textContent = query
      ? "还没有找到匹配的文档。"
      : status === "trash"
        ? "垃圾箱是空的。"
        : status === "published"
          ? "发布后的文档会出现在这里。"
          : "还没有文档。从一个想法开始吧。";
    if (!query && status !== "trash") {
      const action = document.createElement("button");
      action.textContent = "＋ 新建一篇文档";
      action.addEventListener("click", () => void createDocument());
      hint.append(action);
    }
    area.append(hint);
  }
  renderEmptyEditor();
  element("document-total").textContent = `${total} 篇`;
  element("load-more-documents").hidden = documents.length >= total;
}
let existing = 0;
/** The first-visit invitation is only for a space without any document. */
function renderEmptyEditor() {
  const missed = Boolean(query) && !documents.length;
  const recent = documents.find((doc) => doc.status !== "trash");
  element("editor-empty-title").textContent = missed
    ? "没有找到匹配的文档。"
    : existing ? "从左侧选一篇，接着写。" : "给一个想法，留一页纸。";
  element("editor-empty-hint").textContent = missed
    ? `「${query}」在当前范围里没有结果。换个关键词，或清除搜索查看全部文档。`
    : existing
      ? "点开任意一篇继续编辑，也可以新建或导入。修改会自动保存。"
      : "站内写作会自动保存草稿。也可以把 Markdown、TXT 和配套图片一起带进来。";
  element("empty-clear").hidden = !missed;
  // Published lists are ordered by date, so their first entry is not the last one edited.
  element("empty-continue").hidden = missed || !existing || !recent || status === "published" || Boolean(query);
  const create = element("empty-new-document");
  create.textContent = existing ? "新建文档" : "写第一篇文档";
  create.className = existing ? "button" : "button button-primary";
}
element("empty-continue").addEventListener("click", () => {
  const recent = documents.find((doc) => doc.status !== "trash");
  if (recent) void selectDocument(recent.id);
});
element("empty-clear").addEventListener("click", () => {
  status = "all";
  query = "";
  const search = element<HTMLInputElement>("manage-search");
  search.value = "";
  syncTabs();
  void loadList();
  search.focus();
});
/** Only what this account wrote or worked on; otherwise everything in the space. */
let mine = false;
async function loadList(append = false) {
  const version = ++listVersion;
  const params = new URLSearchParams({
    status,
    limit: "60",
    offset: append ? String(documents.length) : "0",
  });
  if (query) params.set("q", query);
  if (mine) params.set("mine", "1");
  try {
    const result = await requestJSON<DocumentList>(`/api/documents?${params}`);
    if (version !== listVersion) return;
    element("document-list").removeAttribute("aria-busy");
    documents = append ? [...documents, ...result.documents] : result.documents;
    total = result.total;
    existing = result.stats.draft + result.stats.published + result.stats.trash;
    element("count-all").textContent = String(
      result.stats.draft + result.stats.published,
    );
    for (const name of ["draft", "published", "trash"] as const)
      element(`count-${name}`).textContent = String(result.stats[name]);
    quota(result.quota);
    renderList();
  } catch (error) {
    if (version === listVersion) {
      element("document-list").removeAttribute("aria-busy");
      notice(errorMessage(error), true);
      if (!documents.length)
        element("document-list").textContent =
          "文档暂时无法加载，请检查连接后刷新。";
    }
  }
}
/** Chosen while another one was still being stored or opened: opened next. */
let wanted = "";
function opening(id: string) {
  element("document-list")
    .querySelectorAll<HTMLElement>("[data-document-id]")
    .forEach((row) => {
      const on = row.dataset.documentId === id;
      row.classList.toggle("is-opening", on);
      const state = row.querySelector<HTMLElement>(".document-list-state");
      if (!state) return;
      state.dataset.usual ||= state.textContent || "";
      state.textContent = on ? "正在打开…" : state.dataset.usual;
    });
}
function follow() {
  const next = wanted;
  wanted = "";
  opening("");
  if (next && next !== editor.current?.id) void selectDocument(next);
}
async function selectDocument(id: string) {
  if (busy) {
    wanted = id;
    opening(id);
    return;
  }
  if (editor.current?.id === id) return;
  busy = true;
  editor.lock(true);
  opening(id);
  try {
    if (!(await editor.flush())) return;
    const doc = await requestJSON<DocumentDetail>(
      `/api/documents/${encodeURIComponent(id)}`,
    );
    editor.open(doc);
    // The last message was about the document that has just been left.
    notice("");
    renderList();
    history.replaceState(null, "", `/manage/?id=${encodeURIComponent(doc.id)}`);
    if (window.innerWidth <= 620)
      element("editor-panel").scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  } catch (error) {
    notice(errorMessage(error), true);
  } finally {
    busy = false;
    editor.lock(false);
    follow();
  }
}
async function createDocument(
  template?: DraftTemplate,
  requestedTitle = "",
  writing?: WritingTemplateKind,
): Promise<boolean> {
  if (busy) return false;
  busy = true;
  editor.lock(true);
  const button = element<HTMLButtonElement>("new-document");
  button.disabled = true;
  try {
    if (!(await editor.flush())) return false;
    const content = writing
      ? writingTemplateDraft(writing)
      : template
        ? draftTemplate(template)
        : {
            title: requestedTitle || "未命名文档",
            description: "",
            source: "",
          };
    const doc = await requestJSON<DocumentDetail>(
      "/api/documents",
      jsonRequest("POST", {
        ...content,
        date: today(),
        tags: [],
        category: "",
        cover: "",
      }),
    );
    editor.open(doc);
    status = "draft";
    query = "";
    element<HTMLInputElement>("manage-search").value = "";
    syncTabs();
    history.replaceState(null, "", `/manage/?id=${encodeURIComponent(doc.id)}`);
    await loadList();
    element<HTMLInputElement>("document-title").focus();
    element<HTMLInputElement>("document-title").select();
    notice(
      writing && writing !== "blank"
        ? "写作骨架已放入新草稿。替换编辑提示后，预览并发布自己的内容。"
        : template
          ? "演示模板已放入新草稿。替换为自己的内容，预览后即可发布。"
          : "新文档已创建，接下来的修改会自动保存为草稿。",
    );
    return true;
  } catch (error) {
    notice(errorMessage(error), true);
    return false;
  } finally {
    busy = false;
    wanted = "";
    editor.lock(false);
    button.disabled = false;
  }
}
setupWritingTemplates((kind) => createDocument(undefined, "", kind));
async function openImport() {
  if (busy || !(await editor.flush())) return;
  importer.open();
}
async function mutate(
  action: "publish" | "unpublish" | "trash" | "restore" | "delete" | "milestone",
) {
  if (busy || !editor.current) return;
  const title = editor.current.title;
  if (
    action === "trash" &&
    !confirm(`将《${title}》移入垃圾箱？之后可以恢复为草稿。`)
  )
    return;
  if (
    action === "delete" &&
    !confirm(
      `永久删除《${title}》？此操作不可恢复，请确认已导出需要保留的内容。`,
    )
  )
    return;
  busy = true;
  editor.lock(true);
  const buttons = [
    "milestone-document",
    "publish-document",
    "unpublish-document",
    "trash-document",
    "restore-document",
    "delete-document",
  ].map((id) => element<HTMLButtonElement>(id));
  buttons.forEach((button) => {
    button.disabled = true;
  });
  try {
    if (!(await editor.flush()) || !editor.current) return;
    const doc = editor.current;
    if (
      action === "publish" &&
      (doc.status === "published" || doc.visibility === "public") &&
      !(await revisions.reviewPublished(doc))
    )
      return;
    if (action === "delete") {
      await requestJSON(
        `/api/documents/${doc.id}`,
        jsonRequest("DELETE", { version: doc.version }),
      );
      editor.clear();
      history.replaceState(null, "", "/manage/");
      notice(`《${title}》已永久删除。`);
    } else {
      const result = await requestJSON<DocumentDetail>(
        `/api/documents/${doc.id}/${action}`,
        jsonRequest("POST", { version: doc.version }),
      );
      editor.open(result);
      if (action === "milestone") notice(`《${title}》已保留当前工作稿，可在「历史版本」中找回里程碑。`);
      if (action === "publish")
        notice(result.visibility === "public"
          ? `《${title}》已公开发布，访客可在博客与 RSS 查看。`
          : `《${title}》已发布，所有已登录的空间成员均可阅读。`);
      if (action === "unpublish") notice(`《${title}》已撤回发布，保留为草稿。`);
      if (action === "trash") {
        status = "trash";
        notice(`《${title}》已移入垃圾箱，仍然可以恢复。`);
      }
      if (action === "restore") {
        status = "draft";
        notice(`《${title}》已恢复为草稿，目前没有发布。`);
      }
      syncTabs();
    }
    await loadList();
  } catch (error) {
    notice(errorMessage(error), true);
  } finally {
    busy = false;
    editor.lock(false);
    buttons.forEach((button) => {
      button.disabled = false;
    });
    follow();
  }
}
async function openDocumentHistory() {
  if (busy || !editor.current) return;
  busy = true;
  editor.lock(true);
  try {
    if (!(await editor.flush()) || !editor.current) return;
    const restored = await revisions.open(editor.current);
    if (restored) {
      editor.open(restored);
      notice(
        restored.status === "published"
          ? "历史版本已恢复到工作副本，线上已发布内容保持原样。检查后可以再次发布。"
          : "历史版本已恢复到草稿，目前没有发布。",
      );
      await loadList();
    }
  } catch (error) {
    notice(errorMessage(error), true);
  } finally {
    busy = false;
    editor.lock(false);
    follow();
  }
}
element("open-document-history").addEventListener(
  "click",
  () => void openDocumentHistory(),
);

async function exportDocument(bundle: boolean) {
  if (!editor.current || busy || !(await editor.flush())) return;
  const link = document.createElement("a");
  link.href = `/api/documents/${editor.current.id}/export${bundle ? "?format=zip" : ""}`;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}

for (const id of ["new-document", "empty-new-document"])
  element(id).addEventListener("click", () => void createDocument());
for (const id of ["open-import", "empty-import"])
  element(id).addEventListener("click", () => void openImport());
for (const action of [
  "milestone",
  "publish",
  "unpublish",
  "trash",
  "restore",
  "delete",
] as const)
  element(`${action}-document`).addEventListener(
    "click",
    () => void mutate(action),
  );
element("export-markdown").addEventListener(
  "click",
  () => void exportDocument(false),
);
element("export-bundle").addEventListener(
  "click",
  () => void exportDocument(true),
);
element("load-more-documents").addEventListener(
  "click",
  () => void loadList(true),
);
document
  .querySelectorAll<HTMLButtonElement>("[data-scope]")
  .forEach((button, _, scopes) =>
    button.addEventListener("click", async () => {
      if (!(await editor.flush())) return;
      mine = button.dataset.scope === "mine";
      scopes.forEach((other) => {
        other.classList.toggle("active", other === button);
        other.setAttribute("aria-pressed", String(other === button));
      });
      await loadList();
    }),
  );
document
  .querySelectorAll<HTMLButtonElement>("[data-status]")
  .forEach((button) =>
    button.addEventListener("click", async () => {
      if (!(await editor.flush())) return;
      status = button.dataset.status || "all";
      syncTabs();
      await loadList();
    }),
  );
element<HTMLInputElement>("manage-search").addEventListener(
  "input",
  (event) => {
    query = (event.target as HTMLInputElement).value.trim();
    // Until the answer is there, what is listed belongs to the words before.
    element("document-list").setAttribute("aria-busy", "true");
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadList(), 250);
  },
);
window.addEventListener("online", () => {
  notice("连接已恢复，正在尝试保存当前修改。");
  void editor.flush();
  void loadList();
});
window.addEventListener("offline", () =>
  notice("当前网络已断开。编辑内容保留在本页，恢复连接后会尝试保存。", true),
);
document.addEventListener(
  "click",
  (event) => {
    if (
      !(event.target instanceof Element) ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const logout = event.target.closest<HTMLButtonElement>("[data-logout]");
    const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
    const leaving =
      anchor &&
      !anchor.hasAttribute("download") &&
      anchor.target !== "_blank" &&
      (anchor.origin !== location.origin ||
        anchor.pathname !== location.pathname ||
        anchor.search !== location.search);
    if (!logout && !leaving) return;
    if (busy) {
      event.preventDefault();
      event.stopImmediatePropagation();
      notice("正在完成当前操作，请稍候再离开。");
      return;
    }
    if (!editor.hasPendingWork) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void editor.flush().then((saved) => {
      if (saved) {
        if (logout) logout.click();
        else if (anchor) location.assign(anchor.href);
      }
    });
  },
  { capture: true },
);
void (async () => {
  const params = new URLSearchParams(location.search);
  const intent = manageIntent(params);
  if (!intent) {
    if (params.get("status") === "draft") status = "draft";
    query = Array.from(params.get("q") || "").slice(0, 256).join("").trim();
    element<HTMLInputElement>("manage-search").value = query;
    syncTabs();
  }
  await loadList();
  if (intent?.kind === "document") await selectDocument(intent.id);
  if (intent?.kind === "new" || intent?.kind === "template") {
    // Consume before the request: a reload must never repeat a create intent.
    const requestedTitle = intent.kind === "new" ? intent.title : "";
    history.replaceState(null, "", "/manage/");
    await createDocument(
      intent.kind === "template" ? intent.template : undefined,
      requestedTitle,
    );
  }
  if (intent?.kind === "import") importer.open();
})();
