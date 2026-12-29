import {
  commandMatches,
  nextCommandIndex,
} from "../lib/commands";
import { draftSearchHref, resultExcerpt } from "../lib/search-preview";
import { displayMatches } from "./search-highlight";
import { requestJSON, type DocumentList } from "../lib/documents";
import { reviewDocuments } from "../lib/daily";
import { clearPrivateSession, releaseLogoutIntent } from '../lib/auth-lifecycle';
import { initReadingSync, settleReadingSync } from './reading-sync';
import { canEdit, currentUser, ROLE_LABELS } from '../lib/session';
import { confirmOwner, knowMember, putAside, putAway, signedOut, unsent } from '../reader-kit/owner';
import { flush } from '../public-reader/own/shelf';
import './pwa/client';
import './action-menu';
import {
  articleUrl,
  element,
  getState,
  loadIndex,
  loadLibraryIndex,
  queryPublished,
  patchEntry,
  syncBookmarkButtons,
  toast,
  usingExamples,
} from "./shared";

// A shared name belongs only to the chosen card, never every image in a grid.
// Normal links and full-document navigation remain usable without this effect.
document.addEventListener(
  "click",
  (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (
      !link ||
      link.origin !== location.origin ||
      !/^\/articles\/[^/]+\/$/.test(link.pathname)
    )
      return;
    const card = link.closest(".article-card, .featured-card");
    const image = card?.querySelector<HTMLImageElement>(
      ".card-cover img, .featured-image img",
    );
    if (!image) return;
    document
      .querySelectorAll<HTMLElement>("[data-cover-transition]")
      .forEach((previous) => {
        previous.style.removeProperty("view-transition-name");
        previous.removeAttribute("data-cover-transition");
      });
    image.dataset.coverTransition = "";
    image.style.viewTransitionName = "article-cover";
  },
  { capture: true },
);

window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  document
    .querySelectorAll<HTMLElement>("[data-cover-transition]")
    .forEach((image) => {
      image.style.removeProperty("view-transition-name");
      image.removeAttribute("data-cover-transition");
    });
});

document.addEventListener("asher:theme", (event) => {
  if (!(event as CustomEvent<{ saved: boolean }>).detail.saved)
    toast("外观已切换，此浏览器未允许保存偏好。");
});
const chooseTheme = (mode: "light" | "dark" | "system") =>
  document.dispatchEvent(new CustomEvent("asher:choose-theme", { detail: mode }));

const logoutButton = document.querySelector<HTMLButtonElement>("[data-logout]");
let leaveTo = "";
document.querySelector("[data-switch]")?.addEventListener("click", () => { leaveTo = "/login/"; logoutButton?.click(); });
/** Asks what to do with what the account has not received. */
function askUnsent(count: number): Promise<"again" | "keep" | "stay"> {
  const box = document.createElement("dialog");
  box.className = "unsent-dialog";
  box.setAttribute("aria-labelledby", "unsent-title");
  box.innerHTML = `<h2 id="unsent-title">还有记录没有存到账号</h2><p></p><div class="dialog-actions"><button type="button" class="button button-primary" value="again">再试一次</button><button type="button" class="button" value="keep">先退出，下次登录时补存</button><button type="button" class="button" value="stay">不退出</button></div>`;
  box.querySelector("p")!.textContent = `收藏、已读、进度或批注里有 ${count} 项还没存上：可能是网络断了，也可能和另一台设备上的改动对不上，要先在页脚选一个。先退出的话，它们留在这个浏览器里，别的账号看不到，等你下次在这里登录再存。`;
  document.body.append(box);
  box.showModal();
  return new Promise((resolve) => {
    box.addEventListener("click", (event) => { const button = (event.target as Element).closest("button"); if (button) box.close(button.value); });
    box.addEventListener("close", () => { box.remove(); resolve((box.returnValue || "stay") as "again" | "keep" | "stay"); });
  });
}
async function sendEverything(): Promise<number> {
  await Promise.allSettled([settleReadingSync(), flush()]);
  return unsent();
}
logoutButton?.addEventListener("click", async () => {
  if (logoutButton.disabled) return;
  logoutButton.disabled = true;
  let left = await sendEverything();
  while (left) {
    const choice = await askUnsent(left);
    if (choice === "stay") { logoutButton.disabled = false; return; }
    if (choice === "keep") break;
    left = await sendEverything();
  }
  putAside();
  // Device protection follows the user's intent even if the network loses the
  // logout response. Server-session termination is confirmed separately.
  const cleanup = clearPrivateSession('logout');
  try {
    const response = await fetch("/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Logout unavailable");
    const cleared = await cleanup;
    putAway(false);
    signedOut(true);
    location.replace(cleared && leaveTo || `/login/?reason=logout${cleared ? '' : '&cleanup=incomplete'}`);
  } catch {
    const cleared = await cleanup;
    releaseLogoutIntent();
    toast(cleared
      ? '本机离线资料已锁定并清除；服务器尚未确认退出，请联网后重试。'
      : '本机离线资料已锁定，但清理和服务器退出尚未确认，请联网后重试。');
    logoutButton.disabled = false;
  }
});

const dialog = document.querySelector<HTMLDialogElement>("#search-dialog");
const query = document.querySelector<HTMLInputElement>("#quick-search");
const results = document.querySelector<HTMLElement>("#quick-results");
const searchStatus = document.getElementById("quick-search-status");
const scopes = document.getElementById("quick-scopes");
const scopeHints = {
  published: "搜索已发布文章，或输入 > 执行操作…",
  draft: "搜索草稿与随手记…",
  annotations: "搜索批注、摘录或文章标题…",
  attachments: "搜索文件名、图片说明、格式或文档标题…",
};
type SearchScope = keyof typeof scopeHints;
let searchScope: SearchScope = "published";
let editorAccess = false;
let searchVersion = 0;
let quickTimer: ReturnType<typeof setTimeout>;
let quickRequest: AbortController | undefined;
let selectedIndex = -1;
let renderedTerm = "";
let resumeArticle: { id: string; title: string } | undefined;
interface Command {
  editorOnly?: boolean;
  title: string;
  detail: string;
  aliases: string[];
  href?: string;
  action?: () => void;
}
function commands(): Command[] {
  const actions: Command[] = [
    {
      title: "随手记",
      editorOnly: true,
      detail: "快速保存一个想法为草稿",
      aliases: ["note", "capture", "笔记", "记录"],
      action: () =>
        document.dispatchEvent(new CustomEvent("quick-capture:open")),
    },
    {
      title: "新建文档",
      editorOnly: true,
      detail: "从一个新想法开始",
      aliases: ["new", "write", "写作"],
      href: "/manage/?new=1",
    },
    {
      title: "随机回顾",
      detail: "重新阅读一篇已发布文章",
      aliases: ["random", "review", "回顾", "旧文"],
      action: () => void openRandomArticle(),
    },
    {
      title: "导入文档",
      editorOnly: true,
      detail: "带入 Markdown、TXT 与配图",
      aliases: ["import", "upload", "上传"],
      href: "/manage/?import=1",
    },
    {
      title: "资料收件箱",
      editorOnly: true,
      detail: "整理待验证资料，找到尚未归入路线的文档",
      aliases: ["inbox", "整理", "收件箱", "验证"],
      href: "/inbox/",
    },
    {
      title: "段落检索",
      detail: "定位已发布文章中的正文与代码",
      aliases: ["passage", "search", "段落", "检索", "代码"],
      href: "/search/",
    },
    {
      title: "技术学习路线",
      editorOnly: true,
      detail: "按方向、章节循序学习，回到上次读到的地方",
      aliases: ["learn", "course", "路线", "课程", "章节"],
      href: "/learn/",
    },
    {
      title: "专题工作台",
      editorOnly: true,
      detail: "整理阅读路径、问题与对照研究",
      aliases: ["workspace", "topic", "研究", "专题", "对照"],
      href: "/workspaces/",
    },
    {
      title: "知识图谱",
      detail: "沿着引用与关联探索文档",
      aliases: ["graph", "连接", "双链", "图谱"],
      href: "/graph/",
    },
    {
      title: "我的书架",
      detail: "查看阅读与收藏",
      aliases: ["library", "书架"],
      href: "/library/",
    },
    {
      title: "全部文章",
      detail: "浏览已发布内容",
      aliases: ["articles", "浏览"],
      href: "/articles/",
    },
    {
      title: "首页",
      editorOnly: true,
      detail: "返回今日与最新内容",
      aliases: ["home", "today", "今天"],
      href: "/",
    },
    {
      title: "内容实验室",
      editorOnly: true,
      detail: "试用交互图表、流程图和内容模板",
      aliases: ["lab", "实验", "模板"],
      href: "/lab/",
    },
    {
      title: "切换主题",
      detail: "在亮色与暗色之间切换",
      aliases: ["theme", "light", "dark", "外观"],
      action: () =>
        chooseTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"),
    },
    {
      title: "主题跟随系统",
      detail: "随设备的亮色或暗色设置自动变化",
      aliases: ["theme", "system", "auto", "外观"],
      action: () => chooseTheme("system"),
    },
  ];
  const entry = resumeArticle && getState()[resumeArticle.id];
  return resumeArticle && entry && entry.progress > 0 && !entry.read
    ? [
        {
          title: "继续阅读",
          detail: resumeArticle.title,
          aliases: ["resume", "continue"],
          href: articleUrl(resumeArticle.id, true),
        },
        ...actions,
      ]
    : actions;
}
async function openRandomArticle() {
  try {
    const articles = reviewDocuments(await loadIndex());
    if (!articles.length) {
      toast("目前没有可回顾的已发布文章。");
      return;
    }
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    location.assign(articleUrl(articles[bytes[0] % articles.length].id));
  } catch {
    toast("暂时无法读取已发布文章，请检查连接后重试。");
  }
}
function row(node: HTMLAnchorElement | HTMLButtonElement) {
  node.dataset.commandRow = "";
  node.id = `command-result-${results?.querySelectorAll("[data-command-row]").length || 0}`;
  return node;
}
function renderActions(term: string) {
  if (!results) return;
  const actions = commands().filter((command) =>
    (!command.editorOnly || editorAccess) && commandMatches(command.title, command.aliases, term),
  );
  if (actions.length)
    results.append(element("p", "command-section-title", "快速行动"));
  actions.forEach((command) => {
    const entry = row(
      command.href
        ? element("a", "command-action")
        : element("button", "command-action"),
    );
    if (entry instanceof HTMLAnchorElement) entry.href = command.href!;
    else {
      entry.type = "button";
      entry.addEventListener("click", () => {
        dialog?.close();
        command.action?.();
      });
    }
    const icon = element(
      "span",
      "command-symbol",
      command.title.includes("主题")
        ? "◐"
        : command.title === "内容实验室"
          ? "✧"
          : command.title === "导入文档"
            ? "↥"
            : command.title === "继续阅读"
              ? "↗"
              : "+",
    );
    icon.setAttribute("aria-hidden", "true");
    const label = element("span");
    label.append(
      element("strong", "", command.title),
      element("small", "", command.detail),
    );
    const enter = element("kbd", "", "↵");
    enter.setAttribute("aria-hidden", "true");
    entry.append(icon, label, enter);
    results?.append(entry);
  });
  return actions.length;
}
interface ResourceHit {
  documentId: string;
  title: string;
  status: "published" | "working" | "draft";
  annotationId?: string;
  quote?: string;
  body?: string;
  asset?: string;
  source?: string;
  caption?: string;
  available?: boolean;
}
interface ResourcePage {
  items: ResourceHit[];
  total: number;
  hasMore: boolean;
  truncated: boolean;
}

function appendResource(container: HTMLElement, hit: ResourceHit, term: string) {
  const item = element("div", "resource-result");
  const link = row(element("a", "search-result")) as HTMLAnchorElement;
  const state = { published: "已发布", working: "工作稿", draft: "草稿" }[hit.status];
  const anchor = hit.annotationId ? "#annotation-" + encodeURIComponent(hit.annotationId) : "";
  link.href = hit.status === "published" ? articleUrl(hit.documentId) + anchor : `/manage/?id=${encodeURIComponent(hit.documentId)}`;
  link.addEventListener("click", () => dialog?.close());
  const title = element("strong");
  displayMatches(title, hit.title, term);
  const format = hit.asset?.split(".").pop()?.toUpperCase();
  const detail = hit.asset ? `${hit.source} · ${format} · ${state}` : "批注 · 已发布文章";
  link.append(element("small", "", detail), title);
  const excerpt = (value: string) => {
    const line = element("p");
    displayMatches(line, value, term);
    link.append(line);
  };
  if (hit.quote) excerpt(`摘录「${hit.quote}」`);
  if (hit.body) excerpt(hit.body);
  item.append(link);
  if (hit.asset && /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/.test(hit.asset)) {
    if (hit.caption) excerpt(hit.caption);
    if (!hit.caption || term.split(/\s+/).some(t => hit.asset!.includes(t.toLowerCase()))) excerpt(hit.asset);
    if (hit.available) {
      const image = row(element("a", "quiet-link mint", "查看原图 ↗")) as HTMLAnchorElement;
      image.href = "/api/assets/" + hit.asset;
      image.target = "_blank";
      image.rel = "noopener noreferrer";
      image.setAttribute("aria-label", "查看原图 · " + (hit.caption || hit.asset));
      item.append(image);
    } else item.append(element("small", "", "原图不可用"));
  }
  container.append(item);
}

async function resourceSearch(scope: "annotations" | "attachments", term: string, offset: number, version: number, signal: AbortSignal) {
  if (!results || !searchStatus) return;
  const attachments = scope === "attachments";
  const label = attachments ? "图片附件" : "批注";
  const hint = attachments
    ? "查找正文和封面引用的站内图片，含草稿与工作稿。可搜原名（如有）、说明、格式、来源或标题，不识别图中文字。"
    : "查找你自己写的批注。可搜批注内容、保存的原文摘录或文章标题。";
  results.append(element("p", "resource-hint", hint));
  searchStatus.textContent = "仅编辑和管理员可查阅";
  if (!term) return;
  const limit = 8;
  const params = new URLSearchParams({ q: term, limit: String(limit), offset: String(offset) });
  const loading = element("p", "search-hint", "正在查找…");
  results.append(loading);
  try {
    const data = await requestJSON<ResourcePage>(`/api/search/${scope}?${params}`, { signal });
    if (version !== searchVersion) return;
    loading.remove();
    searchStatus.textContent = `${label} · ${data.total} 条匹配${data.truncated ? " · 仅部分结果" : ""}`;
    if (data.truncated) results.append(element("p", "resource-hint", "已达到检索上限，部分内容未扫描。"));
    if (!data.items.length) results.append(element("p", "search-hint", `${label}中没有匹配项。`));
    for (const hit of data.items) appendResource(results, hit, term);
    if (offset || data.hasMore) {
      const pager = element("div", "resource-pages");
      const addPage = (text: string, start: number) => {
        const button = row(element("button", "quiet-link mint", text)) as HTMLButtonElement;
        button.type = "button";
        button.addEventListener("click", () => {
          query?.focus();
          void quickSearch(start);
        });
        pager.append(button);
      };
      if (offset) addPage("上一页", Math.max(0, offset - limit));
      pager.append(element("span", "", `第 ${offset / limit + 1} 页`));
      if (data.hasMore) addPage("下一页", offset + limit);
      results.append(pager);
    }
  } catch {
    if (version !== searchVersion) return;
    loading.remove();
    results.append(element("p", "search-hint", "暂时无法查找，请检查连接、登录状态与编辑权限后重试。"));
    searchStatus.textContent = "搜索暂时不可用";
  }
}

async function quickSearch(offset = 0) {
  if (!results || !query) return;
  const version = ++searchVersion;
  quickRequest?.abort();
  quickRequest = new AbortController();
  selectedIndex = -1;
  const term = query.value.trim();
  renderedTerm = term;
  results.replaceChildren();
  results.scrollTop = 0;
  if (editorAccess && (searchScope === "annotations" || searchScope === "attachments") && !term.startsWith(">")) {
    return resourceSearch(searchScope, term, offset, version, quickRequest.signal);
  }
  const drafts = editorAccess && searchScope === "draft" && !term.startsWith(">");
  if (drafts && !term) {
    results.append(element("p", "search-hint", "输入关键词查找未发布的草稿和随手记。"));
    if (searchStatus) searchStatus.textContent = "仅编辑和管理员可查阅";
    return;
  }
  const actionCount = drafts ? 0 : renderActions(term);
  if (!term || term.startsWith(">")) {
    if (!actionCount)
      results.append(
        element(
          "p",
          "search-hint",
          "没有匹配的操作，试试“新建”“导入”或“主题”。",
        ),
      );
    if (searchStatus)
      searchStatus.textContent = term
        ? `${actionCount || 0} 个操作`
        : usingExamples() ? "搜索示例文章" : "搜索已发布内容 · 输入 > 执行操作";
    return;
  }
  const loading = element("p", "search-hint", "正在查找…");
  results.append(loading);
  const started = performance.now();
  try {
    const data = drafts
      ? await requestJSON<DocumentList>(
          "/api/documents?" + new URLSearchParams({ status: "draft", q: term, limit: "7" }),
          { signal: quickRequest.signal },
        )
      : await queryPublished(term, "", "", 0, 7, quickRequest.signal);
    if (version !== searchVersion) return;
    loading.remove();
    const scope = drafts ? "草稿与随手记" : usingExamples() ? "示例文章" : "已发布文章";
    if (searchStatus)
      searchStatus.textContent = `${scope} · ${data.total} 篇匹配 · ${Math.max(1, Math.round(performance.now() - started))} ms`;
    if (!data.documents.length)
      results.append(
        element("p", "search-hint", `${scope}中没有匹配项。`),
      );
    else results.append(element("p", "command-section-title", scope));
    data.documents.forEach((article) => {
      const link = row(element("a", "search-result")) as HTMLAnchorElement;
      link.href = drafts ? `/manage/?id=${encodeURIComponent(article.id)}` : articleUrl(article.id);
      const title = element("strong");
      displayMatches(title, article.title, term);
      const snippet = element("p");
      displayMatches(snippet, resultExcerpt(article, term), term);
      const kind = drafts ? (article.kind === "note" ? "随手记 · 草稿" : "草稿") : article.demo ? "示例文章" : "已发布";
      link.append(element("small", "", kind), title, snippet);
      results?.append(link);
    });
    const all = row(element("a", "quiet-link mint", drafts ? "在写作空间查看全部草稿结果 →" : "查看全部搜索结果 →")) as HTMLAnchorElement;
    all.href = drafts ? draftSearchHref(term) : `/articles/?q=${encodeURIComponent(term)}${usingExamples() ? "&examples=1" : ""}`;
    results.append(all);
    if (!drafts && !usingExamples()) {
      const passages = row(element("a", "quiet-link mint", "定位正文与代码中的段落 →"));
      (passages as HTMLAnchorElement).href = `/search/?q=${encodeURIComponent(term)}`;
      results.append(passages);
    }
  } catch {
    if (version === searchVersion) {
      loading.remove();
      results.append(
        element(
          "p",
          "search-hint",
          "搜索索引暂时无法加载，请检查连接后重新输入。",
        ),
      );
      if (searchStatus) searchStatus.textContent = "连接暂时不可用";
    }
  }
}
function selectScope(scope: SearchScope) {
  searchScope = editorAccess && !usingExamples() ? scope : "published";
  scopes?.querySelectorAll<HTMLButtonElement>("[data-quick-scope]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.quickScope === searchScope));
  });
  if (query) query.placeholder = scopeHints[searchScope];
}
scopes?.addEventListener("click", event => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-quick-scope]");
  if (!button) return;
  clearTimeout(quickTimer);
  selectScope(button.dataset.quickScope as SearchScope);
  query?.focus();
  void quickSearch();
});
document.getElementById("quick-search-form")?.addEventListener("submit", event => {
  if (searchScope === "published") return;
  event.preventDefault();
  if (!editorAccess) return;
  if (searchScope === "draft") location.assign(draftSearchHref(query?.value || ""));
  else if (renderedTerm === query?.value.trim()) results?.querySelector<HTMLAnchorElement>(".search-result")?.click();
  else {
    clearTimeout(quickTimer);
    void quickSearch();
  }
});
function resetPrivateSearch() {
  if (searchScope === "published") return;
  if (query) query.value = "";
  results?.replaceChildren();
  selectScope("published");
}
async function openSearch() {
  resumeArticle = undefined;
  document.querySelector<HTMLDialogElement>("#capture-dialog[open]")?.close();
  if (!dialog?.open) {
    // A rapid reopen can happen before the queued close event runs.
    resetPrivateSearch();
    dialog?.showModal();
  }
  query?.focus();
  void quickSearch();
  const state = getState();
  if (Object.values(state).some((entry) => entry.progress > 0 && !entry.read)) {
    const version = searchVersion;
    try {
      const articles = await loadLibraryIndex();
      if (!dialog?.open || version !== searchVersion) return;
      const currentState = getState();
      resumeArticle = articles
        .filter(
          (article) =>
            currentState[article.id]?.progress > 0 &&
            !currentState[article.id]?.read,
        )
        .sort(
          (a, b) => currentState[b.id].updatedAt - currentState[a.id].updatedAt,
        )[0];
      if (dialog?.open && version === searchVersion && !query?.value.trim())
        void quickSearch();
    } catch {
      /* Available commands do not depend on reading history loading. */
    }
  }
}
document
  .querySelector("[data-open-search]")
  ?.addEventListener("click", () => void openSearch());
document
  .querySelector("[data-close-search]")
  ?.addEventListener("click", () => dialog?.close());
query?.addEventListener("input", (event) => {
  searchVersion++;
  quickRequest?.abort();
  clearTimeout(quickTimer);
  if ((event as InputEvent).isComposing) return;
  if (query.value.trim().startsWith(">")) {
    selectScope("published");
    void quickSearch();
  }
  else quickTimer = setTimeout(() => void quickSearch(), 180);
});
query?.addEventListener("compositionend", () => {
  clearTimeout(quickTimer);
  if (query.value.trim().startsWith(">")) {
    selectScope("published");
    void quickSearch();
  }
  else quickTimer = setTimeout(() => void quickSearch(), 180);
});
dialog?.addEventListener("close", () => {
  // The close event is queued. A rapid Cmd+K reopen must keep its new request.
  if (dialog.open) return;
  resetPrivateSearch();
  searchVersion++;
  quickRequest?.abort();
  clearTimeout(quickTimer);
  selectedIndex = -1;
});
dialog?.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    dialog.close();
    return;
  }
  if (
    (event.key === "ArrowDown" || event.key === "ArrowUp") &&
    renderedTerm !== query?.value.trim()
  ) {
    clearTimeout(quickTimer);
    void quickSearch();
  }
  const rows = [
    ...(results?.querySelectorAll<HTMLAnchorElement | HTMLButtonElement>(
      "[data-command-row]",
    ) || []),
  ];
  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length) {
    event.preventDefault();
    const focused = rows.findIndex((entry) => entry === document.activeElement);
    selectedIndex = nextCommandIndex(
      focused >= 0 ? focused : selectedIndex,
      rows.length,
      event.key === "ArrowDown" ? 1 : -1,
    );
    rows.forEach((entry, index) =>
      entry.classList.toggle("command-selected", index === selectedIndex),
    );
    rows[selectedIndex].focus({ preventScroll: true });
    rows[selectedIndex].scrollIntoView({ block: "nearest" });
  } else if (
    event.key === "Enter" &&
    selectedIndex >= 0 &&
    rows[selectedIndex] === document.activeElement
  ) {
    event.preventDefault();
    rows[selectedIndex].click();
  }
});
dialog?.addEventListener("click", (event) => {
  if (event.target === dialog) {
    const r = dialog.getBoundingClientRect();
    if (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    )
      dialog.close();
  }
});
document.addEventListener("keydown", (event) => {
  if (
    !event.isComposing &&
    (event.metaKey || event.ctrlKey) &&
    event.key.toLowerCase() === "k"
  ) {
    event.preventDefault();
    void openSearch();
  }
});
document.addEventListener("click", (event) => {
  const target = event.target as Element;
  const button = target.closest<HTMLButtonElement>("[data-bookmark]");
  if (button?.dataset.bookmark) {
    const id = button.dataset.bookmark;
    const bookmarked = !getState()[id]?.bookmarked;
    const saved = patchEntry(id, { bookmarked });
    if (saved) toast(bookmarked ? "已放入我的书架" : "已取消收藏");
  }
});
syncBookmarkButtons();

// Mark the page with the account's role so writing tools can be hidden from
// readers. What one reads and keeps belongs to the account, whatever its role.
void currentUser().then((user) => {
  if (user) { document.documentElement.dataset.role = user.role; const changed = Boolean(user.id && confirmOwner(user)); knowMember(); if (changed) { location.reload(); return; }
    const name = document.querySelector<HTMLElement>('[data-account-name]'); if (name) { name.textContent = `${user.username} · ${ROLE_LABELS[user.role]}`; name.hidden = false; } }
  editorAccess = canEdit(user);
  if (scopes) scopes.hidden = !editorAccess || usingExamples();
  if (dialog?.open && editorAccess) void quickSearch();
  initReadingSync();
  // Asked for on a public page: this is where everything of the account is put away.
  let to = ''; try { to = sessionStorage.getItem('asher-leave') || ''; sessionStorage.removeItem('asher-leave'); } catch { /* Nothing was asked. */ }
  if (user && /^\/(?:blog|login)\/(?!\/)/.test(to)) { leaveTo = to; logoutButton?.click(); }
});

const density = document.querySelector<HTMLButtonElement>("#compact-view");
if (density) {
  const setCompact = (active: boolean) => {
    document.documentElement.classList.toggle("compact-view", active);
    density.setAttribute("aria-pressed", String(active));
    density.textContent = active ? "紧凑列表 ✓" : "紧凑列表";
  };
  try { setCompact(localStorage.getItem("asher-compact") === "1"); } catch { /* optional */ }
  density.addEventListener("click", () => {
    const active = !document.documentElement.classList.contains("compact-view");
    setCompact(active);
    try { localStorage.setItem("asher-compact", active ? "1" : "0"); } catch { /* this page only */ }
    toast(active ? "文章和书架已切换为紧凑列表" : "文章和书架已恢复卡片展示");
  });
}
