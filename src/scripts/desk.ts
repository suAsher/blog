import { requestJSON } from "../lib/documents";
import type { InboxData } from "../lib/inbox";
import { learningProgress, type LearningPath } from "../lib/learning-paths";
import { learningPractice } from "../lib/learning-practice";
import { continuingDocuments, progressLabel, type Dashboard } from "../lib/daily";
import { articleUrl, element, getState, loadLibraryIndex } from "./shared";

let paths: LearningPath[] = [];
let revision = 0;

// Keep titles and progress together, including on the first sync after login.
/** The count is what people look for, so a long name gives way to it. */
function detail(hint: string, count: string) {
  const line = element("small");
  if (!count) line.textContent = hint;
  else line.append(element("span", "desk-hint", hint + " · "), element("span", "desk-count", count));
  return line;
}
function track(
  id: string,
  label: string,
  title: string,
  hint: string,
  href: string,
  percent?: number,
  count = "",
) {
  const target = document.getElementById(id);
  if (!target) return;
  const link = element("a");
  link.href = href;
  link.append(
    element("span", "desk-label", label),
    element("strong", "", title),
    detail(hint, count),
  );
  if (percent !== undefined) {
    const progress = element("progress");
    progress.max = 100;
    progress.value = percent;
    progress.setAttribute("aria-label", label);
    link.append(progress);
  }
  target.replaceChildren(link);
}

export function updateDesk(data: Dashboard) {
  const writing = data.drafts[0] ?? data.recent[0];
  const hero = document.querySelector(".hero");
  hero?.classList.toggle(
    "desk-active",
    data.stats.draft + data.stats.published > 0,
  );
  const date = document.getElementById("desk-date");
  if (date) date.textContent = data.today;
  if (writing) {
    track(
      "continue-writing",
      "继续编辑",
      writing.title,
      writing.status === "draft" ? "草稿 · 打开编辑器" : "打开最新工作稿",
      "/manage/?id=" + encodeURIComponent(writing.id),
    );
  } else {
    track(
      "continue-writing",
      "开始写作",
      "记录第一条笔记",
      "或从下方随手记开始",
      "/manage/?new=1",
    );
  }
}

async function renderProgress() {
  const current = ++revision;
  try {
    const index = await loadLibraryIndex();
    if (current !== revision) return;
    const state = getState();
    const doc = continuingDocuments(index, state)[0];
    if (doc) {
      const progress = state[doc.id].progress;
      track(
        "continue-reading",
        "继续阅读",
        doc.title,
        progressLabel(progress),
        articleUrl(doc.id, true),
        progress,
      );
    } else {
      track(
        "continue-reading",
        "继续阅读",
        "给好奇心，留一个位置。",
        index.length ? "从文章中挑一篇" : "先导入 Markdown 文档",
        index.length ? "/articles/" : "/manage/?import=1",
      );
    }
    const published = new Set(index.map((doc) => doc.id));
    const seats = paths
      .map((path) => ({
        path,
        lessons: learningProgress(path.chapters, published, state),
        practice: learningPractice(path.chapters),
        touched: Math.max(
          0,
          ...path.chapters.flatMap((chapter) =>
            chapter.documentIds.map((id) => state[id]?.updatedAt ?? 0),
          ),
        ),
      }))
      .sort((a, b) => b.touched - a.touched);
    const next = seats.find((row) => row.practice.next);
    if (next) {
      const chapter = next.path.chapters.find(
        (item) => item.id === next.practice.next,
      )!;
      track(
        "continue-practice",
        "待做练习",
        chapter.title,
        next.path.title,
        "/learn/?id=" +
          encodeURIComponent(next.path.id) +
          "#practice-" +
          encodeURIComponent(chapter.id),
        next.practice.percent,
        "已完成 " + next.practice.completed + "/" + next.practice.total,
      );
    } else {
      track(
        "continue-practice",
        "实验室",
        "对比两次测量",
        "计算变化并生成实验草稿",
        "/lab/#compare",
      );
    }
    const list = document.getElementById("home-learning-paths");
    if (!list || !seats.length) return;
    list.replaceChildren(
      ...seats.slice(0, 3).map(({ path, lessons, practice }) => {
        const card = element("a", "learning-entrance-card");
        card.href = "/learn/?id=" + encodeURIComponent(path.id);
        const details = [
          path.chapters.length + " 章",
          lessons.total
            ? "已读 " + lessons.completed + "/" + lessons.total + " 篇"
            : "暂无已发布文章",
        ];
        if (practice.total)
          details.push("实践 " + practice.completed + "/" + practice.total);
        card.append(
          element("span", "eyebrow", "阅读 " + lessons.percent + "%  ↗"),
          element("h3", "", path.title),
          element("p", "", details.join(" · ")),
        );
        return card;
      }),
    );
  } catch {
    if (current !== revision) return;
    track(
      "continue-reading",
      "继续阅读",
      "暂时无法读取进度",
      "前往我的书架",
      "/library/",
    );
    track(
      "continue-practice",
      "学习",
      "查看学习路线",
      "前往章节和实践记录",
      "/learn/",
    );
  }
}

async function loadDesk() {
  const list = document.getElementById("home-learning-paths");
  if (!list) return;
  loadCounts();
  void renderProgress();
  try {
    paths = (
      await requestJSON<{ paths: LearningPath[] }>("/api/learning-paths")
    ).paths;
    await renderProgress();
  } catch {
    track(
      "continue-practice",
      "学习",
      "查看学习路线",
      "前往章节和实践记录",
      "/learn/",
    );
  }
}
function loadCounts() {
  void requestJSON<Pick<InboxData, "counts">>("/api/inbox?limit=1")
    .then(({ counts }) => {
      const pending = document.getElementById("desk-pending");
      const unverified = document.getElementById("desk-unverified");
      for (const [entry, count] of [[pending, counts.pending], [unverified, counts.unverified]] as const) {
        if (!entry) continue;
        let badge = entry.querySelector<HTMLElement>(".app-badge");
        if (!badge) entry.append(
          // Heard and copied, the name and the number stay two things.
          Object.assign(document.createElement("span"), { className: "sr-only", textContent: " · " }),
          (badge = Object.assign(document.createElement("span"), { className: "app-badge" })),
        );
        badge.textContent = String(count);
        badge.classList.toggle("is-none", !count);
      }
    })
    .catch(() => {
      /* Standalone links remain useful offline. */
    });
}

document.addEventListener("reading:change", () => void renderProgress());
document.addEventListener("daily:changed", loadCounts);
document.addEventListener("daily:returned", loadCounts);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) void loadDesk();
});
void loadDesk();
