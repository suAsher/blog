import { updateDesk } from "./desk";
import { requestJSON, type DocumentSummary } from "../lib/documents";
import {
  activityCalendar,
  dailyDocumentHref,
  isLatestDashboardRequest,
  type Dashboard,
} from "../lib/daily";
import {
  retainedDraftAfterSave,
  saveQuickNote,
  TODAY_NOTE_DRAFT_KEY,
} from "../lib/quick-note";
import { noteStatus } from "./note-status";
import { performReadingReview } from "./reading-sync";
import { articleUrl, element, getState, loadLibraryIndex, toast } from "./shared";

const form = document.querySelector<HTMLFormElement>("#today-capture");
const note = document.querySelector<HTMLTextAreaElement>("#today-note");
const status = document.querySelector<HTMLElement>("#today-capture-status");
const panel = document.querySelector<HTMLElement>("#today-dashboard");
const below = document.querySelector<HTMLElement>("#today-below");
const feedback = status ? noteStatus(status) : undefined;
let dashboardVersion = 0;
let reviewVersion = 0;

interface DueReview {
  key: string;
  dueAt: string;
  step: number;
}

interface DueReviews {
  due: DueReview[];
  total: number;
  /** Due plans whose document was deleted or withdrawn. */
  unavailable?: string[];
}

try {
  if (note) note.value = sessionStorage.getItem(TODAY_NOTE_DRAFT_KEY) || "";
} catch {
  /* The form stays usable without tab storage. */
}
function persistDraft() {
  if (!note) return;
  try {
    if (note.value) sessionStorage.setItem(TODAY_NOTE_DRAFT_KEY, note.value);
    else sessionStorage.removeItem(TODAY_NOTE_DRAFT_KEY);
  } catch {
    if (status) status.textContent = "浏览器无法临时备份内容，请保持本页打开。";
  }
}
function documentLink(doc: DocumentSummary, prefix = "", edit = false) {
  const link = element("a", "today-document-link");
  link.href = edit
    ? `/manage/?id=${encodeURIComponent(doc.id)}`
    : dailyDocumentHref(doc);
  link.append(
    element("strong", "", doc.title),
    element(
      "small",
      "",
      `${prefix}${doc.status === "draft" ? "草稿" : "已发布"}`,
    ),
  );
  return link;
}
function section(
  title: string,
  docs: DocumentSummary[],
  empty: string,
  edit = false,
) {
  const container = element("section", "today-list");
  container.append(element("h3", "", title));
  if (!docs.length) container.append(element("p", "", empty));
  else
    container.append(
      ...docs.slice(0, 6).map((doc) => documentLink(doc, "", edit)),
    );
  return container;
}

function unavailableReviews(keys: string[]) {
  const note = element("p", "today-review-missing",
    `另有 ${keys.length} 篇到期文章已删除或未发布，没有计入今天。`);
  const stop = element("button", "quiet-link", "停止提醒");
  stop.type = "button";
  stop.setAttribute("aria-label", `停止提醒这 ${keys.length} 篇打不开的文章`);
  stop.addEventListener("click", () => {
    for (const key of keys) performReadingReview(key, "disable");
    note.remove();
    toast(`已停止提醒 ${keys.length} 篇打不开的文章。`);
  });
  note.append(" ", stop);
  return note;
}

async function renderDueReviews(container: HTMLElement) {
  const version = ++reviewVersion;
  container.replaceChildren(element("h3", "", "今日阅读回顾"), element("p", "", "正在读取回顾计划…"));
  try {
    const [reviews, index] = await Promise.all([
      requestJSON<DueReviews>("/api/reviews?limit=20"),
      loadLibraryIndex(),
    ]);
    if (version !== reviewVersion) return;
    shownReviews = JSON.stringify(reviews);
    const byKey = new Map(index.map(document => [document.id, document]));
    const unreadable = reviews.due.map(due => due.key).filter(key => !byKey.has(key));
    // A plan stopped on this page may not have reached the server yet.
    const missing = [...(reviews.unavailable ?? []), ...unreadable]
      .filter(key => getState()[key]?.review?.enabled !== false);
    const total = reviews.total - unreadable.length;
    container.replaceChildren(element("h3", "", `今日阅读回顾${total ? ` · ${total}` : ""}`));
    if (!total) container.append(element("p", "", "今天没有到期文章。加入回顾后，会按节奏在这里出现。"));
    for (const due of reviews.due) {
      const document = byKey.get(due.key);
      if (!document) continue;
      const link = element("a", "today-document-link");
      link.href = articleUrl(document.id);
      link.append(
        element("strong", "", document.title),
        element("small", "", `第 ${Math.min(3, due.step) + 1} 阶段 · 点击开始回顾`),
      );
      container.append(link);
    }
    if (missing.length) container.append(unavailableReviews(missing));
  } catch {
    if (version !== reviewVersion) return;
    container.replaceChildren(
      element("h3", "", "今日阅读回顾"),
      element("p", "", "回顾计划暂时无法读取；离线记录仍会保留。"),
    );
  }
}
function renderDashboard(data: Dashboard) {
  if (!panel || !below) return;
  shownDashboard = dashboardKey(data);
  const head = element("div", "today-card-heading");
  head.append(element("h3", "", "今日概览"), element("span", "", data.today));
  const stats = element("div", "today-stat-grid");
  for (const [value, label] of [
    [data.stats.draft, "篇我的草稿"],
    [data.stats.published, "篇已发布（空间）"],
    [data.streak.current, "天我连续记录"],
  ] as const) {
    const item = element("div");
    item.append(
      element("strong", "", String(value)),
      element("span", "", label),
    );
    stats.append(item);
  }
  panel.replaceChildren(head, stats);
  const review = element("div", "today-review");
  review.append(element("span", "eyebrow", "温故"));
  const anniversary = data.review.onThisDay[0];
  const selected = anniversary || data.review.random;
  if (selected) {
    review.append(
      element(
        "p",
        "",
        anniversary ? "往年的今天，你写过：" : "翻开一篇旧文章：",
      ),
    );
    const link = element("a", "quiet-link mint", `${selected.title} ↗`);
    link.href = dailyDocumentHref(selected);
    review.append(link);
    const another = element("button", "today-random", "再看一篇");
    another.type = "button";
    another.addEventListener("click", () => void loadDashboard());
    review.append(another);
  } else
    review.append(
      element("p", "", "发布文章后，这里会帮你重新遇见过去的想法。"),
    );
  panel.append(review);

  const map = document.querySelector<HTMLElement>("#today-heatmap");
  const cells = activityCalendar(
    data.today,
    data.activity,
    data.activitySince,
    366,
  );
  map?.replaceChildren(
    ...cells.map((day) => {
      const cell = element(
        "span",
        `today-day ${day.known ? "is-known" : "is-unknown"}`,
      );
      cell.dataset.level = String(Math.min(4, day.count));
      cell.title = day.known
        ? `${day.date} · ${day.count} 篇有内容的记录`
        : `${day.date} · 暂无完整历史记录`;
      cell.setAttribute("role", "listitem");
      cell.setAttribute("aria-label", cell.title);
      return cell;
    }),
  );
  map?.setAttribute(
    "aria-label",
    `过去 366 天写作活动；${data.streak.current} 天连续记录。小圆点表示未知历史。`,
  );
  const streak = document.querySelector<HTMLElement>("#today-streak");
  if (streak)
    streak.textContent = `当前 ${data.streak.current} 天 · 最长 ${data.streak.longest} 天`;
  const history = document.querySelector<HTMLElement>("#today-history-note");
  if (history)
    history.textContent = data.historyComplete
      ? "每格代表当天有内容的文档数。"
      : "小圆点表示尚未记录的历史，不代表那天没有写作。";
  const lists = document.querySelector<HTMLElement>("#today-lists");
  lists?.replaceChildren(
    section(
      "我最近编辑的",
      data.recent,
      "还没有你编辑过的文档。写下第一条，新的想法就会出现在这里。",
      true,
    ),
    section("我的草稿", data.drafts, "目前没有待续的草稿。团队的草稿在写作空间里。", true),
  );
  updateDesk(data);
  const dueReviews = element("section", "today-list today-due-reviews");
  lists?.append(dueReviews);
  void renderDueReviews(dueReviews);
  below.hidden = false;
}
let shownDashboard = "";
let shownReviews = "";
/** What the panels show; the random pick changes with every request and does not count. */
const dashboardKey = ({ review: _review, ...data }: Dashboard) => JSON.stringify(data);
let refreshedAt = 0;
/** Another tab may have saved something. Redraw only what differs, and never the note. */
async function refreshWhenBack() {
  if (document.hidden || !panel || !shownDashboard || Date.now() - refreshedAt < 2000) return;
  refreshedAt = Date.now();
  document.dispatchEvent(new CustomEvent("daily:returned"));
  const version = dashboardVersion;
  try {
    const [dashboard, reviews] = await Promise.all([
      requestJSON<Dashboard>("/api/dashboard"),
      requestJSON<DueReviews>("/api/reviews?limit=20"),
    ]);
    if (version !== dashboardVersion) return;
    if (dashboardKey(dashboard) !== shownDashboard || JSON.stringify(reviews) !== shownReviews)
      renderDashboard(dashboard);
  } catch {
    /* The figures already shown stay until the connection is back. */
  }
}
async function loadDashboard() {
  if (!panel) return;
  const version = ++dashboardVersion;
  try {
    const dashboard = await requestJSON<Dashboard>("/api/dashboard");
    if (isLatestDashboardRequest(version, dashboardVersion)) {
      renderDashboard(dashboard);
    }
  } catch {
    if (!isLatestDashboardRequest(version, dashboardVersion)) return;
    const message = element(
      "p",
      "",
      "今日记录暂时无法读取。请检查连接后重试；静态预览不包含真实活动。",
    );
    const retry = element("button", "quiet-link mint", "重新读取 →");
    retry.type = "button";
    retry.addEventListener("click", () => void loadDashboard());
    panel.replaceChildren(message, retry);
    const writing = document.getElementById("continue-writing");
    const entry = element("a", "", "打开写作空间 →");
    entry.href = "/manage/";
    writing?.replaceChildren(entry);
    if (below) below.hidden = true;
  }
}
form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!note || !status) return;
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
  if (button?.disabled) return;
  button!.disabled = true;
  status.textContent = "正在保存…";
  const submitted = note.value;
  try {
    const doc = await saveQuickNote(submitted);
    note.value = retainedDraftAfterSave(note.value, submitted);
    persistDraft();
    feedback?.saved(doc);
    if (note.value) feedback?.writing();
    // The counters above the form listen to the same event.
    document.dispatchEvent(new CustomEvent("daily:changed"));
  } catch (error) {
    status.textContent =
      error instanceof Error
        ? error.message
        : "保存失败，请重试。内容仍留在输入框里。";
  } finally {
    if (button) button.disabled = false;
  }
});
note?.addEventListener("input", () => {
  persistDraft();
  feedback?.writing();
});
note?.addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    !event.isComposing
  ) {
    event.preventDefault();
    form?.requestSubmit();
  }
});
void loadDashboard();
document.addEventListener("daily:changed", () => void loadDashboard());
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void loadDashboard();
});
window.addEventListener("focus", () => void refreshWhenBack());
document.addEventListener("visibilitychange", () => void refreshWhenBack());
window.addEventListener("beforeunload", (event) => {
  if (note?.value) event.preventDefault();
});
