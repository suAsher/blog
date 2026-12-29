import {
  requestJSON,
  type DocumentList,
  type DocumentSummary,
} from "../../lib/documents";
import { currentLesson, learningProgress, type LearningPath } from "../../lib/learning-paths";
import { readState } from "../../lib/storage";
import { progressLabel } from "../../lib/daily";
import { button, element, get } from "../workspaces/dom";
import { editLearningPath } from "./editor";
import { learningPractice } from "../../lib/learning-practice";
import { mayEdit, pathContext, practicePanel } from "./practice";
import { currentUser } from "../../lib/session";
import { practiceRecords } from "./records";

let paths: LearningPath[] = [];
let documents: DocumentSummary[] = [];
let currentId = new URL(location.href).searchParams.get("id") || "";
export const availableDocuments = () => documents;
export const currentPath = () => paths.find((path) => path.id === currentId);
const published = () =>
  new Set(
    documents.filter((doc) => doc.status === "published").map((doc) => doc.id),
  );
export async function loadLearningPaths(selectId?: string) {
  get("learn-retry").hidden = true;
  get("learn-status").textContent = "正在读取你的知识路线…";
  try {
    // The page speaks to a reader and to an editor differently, so it is known first.
    const [, result, live, snapshots] = await Promise.all([
      currentUser().then((user) => { if (user) document.documentElement.dataset.role = user.role; }),
      requestJSON<{ paths: LearningPath[] }>("/api/learning-paths"),
      loadDocuments("all"),
      loadDocuments("published"),
    ]);
    paths = result.paths;
    const publishedById = new Map(snapshots.map((doc) => [doc.id, doc]));
    documents = live
      .filter((doc) => doc.status !== "trash")
      .map((doc) =>
        doc.status === "published"
          ? (publishedById.get(doc.id) ?? {
              ...doc,
              title: "已发布文档（标题暂不可用）",
              description: "已发布摘要暂时不可用。",
            })
          : doc,
      );
    if (selectId) {
      currentId = selectId;
      const url = new URL(location.href);
      url.searchParams.set("id", selectId);
      history.replaceState(null, "", url);
    }
    if (!currentId && paths.length) currentId = paths[0].id;
    get("learn-status").textContent = paths.length
      ? `${paths.length} 个方向，是空间里共用的路线。已读和实践完成只记在你自己的账号里。`
      : "";
    renderPaths();
    renderDetail();
    // Initial fragments arrive before the asynchronous chapter list exists.
    if (!selectId && /^#(?:chapter|practice)-[a-zA-Z0-9_-]{1,80}$/.test(location.hash)) {
      const target = get("learn-detail").querySelector<HTMLElement>(location.hash);
      // The task sits right above its records; land where both can be seen.
      const task = target?.previousElementSibling;
      (task?.matches(".learn-practice-panel") ? task : target)?.scrollIntoView({ block: "start" });
      target?.querySelector<HTMLElement>(".learn-record-create, summary")?.focus({ preventScroll: true });
    }
  } catch (error) {
    get("learn-status").textContent =
      error instanceof Error ? error.message : "路线读取失败。";
    get("learn-retry").hidden = false;
  } finally {
    get("learn-paths").removeAttribute("aria-busy");
  }
}
async function loadDocuments(status: string): Promise<DocumentSummary[]> {
  const result: DocumentSummary[] = [];
  for (let offset = 0; offset < 10000; offset += 1000) {
    const page = await requestJSON<DocumentList>(
      `/api/documents?status=${status}&limit=1000&offset=${offset}`,
    );
    result.push(...page.documents);
    if (result.length >= page.total || !page.documents.length) return result;
  }
  throw new Error("文章超过本页可处理数量，请先整理文档。");
}
function selectPath(id: string, chapterId = "") {
  currentId = id;
  const url = new URL(location.href);
  url.searchParams.set("id", id);
  url.hash = "";
  history.replaceState(null, "", url);
  renderPaths();
  renderDetail();
  if (chapterId) document.getElementById(`chapter-${chapterId}`)?.scrollIntoView({ block: "start" });
}
/** People remember an article better than the route that holds it. */
function lessonMatch(path: LearningPath, terms: string[]) {
  for (const [index, chapter] of path.chapters.entries())
    for (const id of chapter.documentIds) {
      const title = documents.find((doc) => doc.id === id)?.title || "";
      if (title && terms.every((term) => title.toLowerCase().includes(term)))
        return { chapterId: chapter.id, label: `第 ${index + 1} 章 · ${title}` };
    }
}
function renderPaths() {
  const query = get<HTMLInputElement>("learn-search")
    .value.trim()
    .toLowerCase();
  const terms = query.split(/\s+/).filter(Boolean);
  const lessons = new Map(paths.map((path) => [path.id, terms.length ? lessonMatch(path, terms) : undefined]));
  const visible = paths.filter((path) => lessons.get(path.id) ||
    `${path.title} ${path.description} ${(path.objectives || []).join(" ")} ${path.chapters.map((chapter) => chapter.title).join(" ")}`
      .toLowerCase()
      .includes(query),
  );
  get("learn-paths").replaceChildren(
    ...visible.map((path, index) => {
      const progress = learningProgress(
        path.chapters,
        published(),
        readState(),
      );
      const lesson = lessons.get(path.id);
      const card = button("", () => selectPath(path.id, lesson?.chapterId), path.title);
      card.className = "learn-path-card";
      // The whole visible card is its accessible name, including its metadata.
      card.removeAttribute("aria-label");
      card.dataset.accent = path.accent;
      card.setAttribute("aria-current", String(path.id === currentId));
      card.append(
        element(
          "span",
          "learn-path-number",
          `路线 ${index + 1}`,
        ),
        element("strong", "", path.title),
        element(
          "span",
          "learn-path-desc",
          path.description || "给好奇心一个长期的方向。",
        ),
        element(
          "span",
          "learn-path-meta",
          `${path.chapters.length} 章 · ${progress.total} 篇可读 · ${progress.completed} 篇已读`,
        ),
      );
      const meter = element("progress");
      meter.max = Math.max(1, progress.total);
      meter.value = progress.completed;
      meter.setAttribute(
        "aria-label",
        `${path.title} 已读 ${progress.completed} / ${progress.total} 篇`,
      );
      card.append(meter);
      const practice = learningPractice(path.chapters);
      if (practice.total) card.append(element("span", "learn-path-practice", `${practice.completed} / ${practice.total} 项实践已完成`));
      if (lesson) card.append(element("span", "learn-path-hit", lesson.label));
      return card;
    }),
  );
  if (query && !visible.length)
    get("learn-paths").append(
      element("p", "learn-empty-filter", "没有匹配的方向。这里搜索方向、目标、章节和所收文章的标题；正文请用搜索。"),
    );
  // A route outside the results would read as if it were one of them.
  const detail = get("learn-detail");
  if (currentPath()) detail.hidden = Boolean(query) && !visible.some((path) => path.id === currentId);
  get("learn-empty").hidden = paths.length > 0;
}
function articleLink(id: string, label: string, className = "") {
  const link = element("a", className, label);
  link.href = `/articles/${id}/?path=${currentId}`;
  return link;
}
function renderDetail() {
  const path = currentPath();
  const root = get("learn-detail");
  if (!path) root.hidden = true;
  else if (!get<HTMLInputElement>("learn-search").value.trim()) root.hidden = false;
  root.replaceChildren();
  if (!path) {
    if (currentId && paths.length)
      get("learn-status").textContent =
        "这条路线不存在或已删除，请选择其他方向。";
    return;
  }
  root.dataset.accent = path.accent;
  const state = readState(),
    progress = learningProgress(path.chapters, published(), state);
  const practice = learningPractice(path.chapters);
  const overview = element("header", "learn-overview");
  const text = element("div");
  text.append(
    element("h2", "", path.title),
    element("p", "", path.description),
  );
  const actions = element("div", "learn-overview-actions");
  actions.append(
    element("span", "learn-completion", `${progress.percent}%`),
    element("span", "", `${progress.completed} / ${progress.total} 篇已读`),
  );
  const reading = currentLesson(path.chapters, published(), state);
  if (reading) {
    const title = documents.find((doc) => doc.id === reading.id)?.title || "";
    const link = articleLink(reading.id, "继续上次阅读 →", "button button-primary");
    link.href = `/articles/${reading.id}/?path=${currentId}&resume=1`;
    actions.append(
      element("span", "learn-reading-now", `第 ${reading.chapter + 1} 章 · ${title} · ${progressLabel(state[reading.id].progress)}`),
      link,
    );
  }
  if (progress.next && progress.next !== reading?.id)
    actions.append(
      articleLink(
        progress.next,
        progress.completed ? "继续学习 →" : "开始第一篇 →",
        reading ? "quiet-link" : "button button-primary",
      ),
    );
  else if (progress.total)
    actions.append(element("span", "", "这一程已读完，随时回来重温。"));
  const edit = button("整理章节", () => editLearningPath(path), "整理章节");
  edit.dataset.requires = "editor";
  actions.append(edit);
  overview.append(text, actions);
  const practiceSummary = element("div", "learn-practice-summary");
  practiceSummary.append(
    element("span", "eyebrow", "实践"),
    element("strong", "", practice.total ? `${practice.completed} / ${practice.total} 项实践已完成` : mayEdit() ? "为下一章留一个实践目标" : "这条路线没有实践任务"),
    element("span", "", "读过，与亲手做过，都值得记录。"),
  );
  if (practice.next) {
    const next = element("a", "quiet-link", "前往下一项实践 ↘");
    next.href = `#chapter-${practice.next}`;
    next.addEventListener("click", () => {
      const chapter = document.getElementById(`chapter-${practice.next}`) as HTMLDetailsElement | null;
      if (chapter) chapter.open = true;
    });
    practiceSummary.append(next);
  }
  const layout = element("div", "learn-curriculum");
  const navigation = element("nav", "learn-chapter-nav");
  navigation.setAttribute("aria-label", "章节目录");
  navigation.append(element("span", "eyebrow", "章节目录"));
  const chapters = element("div", "learn-chapters");
  path.chapters.forEach((chapter, index) => {
    const number = String(index + 1).padStart(2, "0");
    const anchor = element("a", "", `${number}　${chapter.title}`);
    anchor.href = `#chapter-${chapter.id}`;
    anchor.addEventListener("click", () => {
      const target = document.getElementById(`chapter-${chapter.id}`) as HTMLDetailsElement | null;
      if (target) target.open = true;
    });
    navigation.append(anchor);
    const section = element("details", "learn-chapter");
    section.id = `chapter-${chapter.id}`;
    section.open = true;
    const summary = element("summary");
    summary.append(
      element("span", "learn-chapter-number", number),
      element("h3", "", chapter.title),
      element(
        "span",
        "learn-chapter-count",
        `${chapter.documentIds.length} 篇　⌄`,
      ),
    );
    section.append(summary);
    if (chapter.goal) {
      const goal = element("div", "learn-chapter-goal");
      goal.append(element("span", "eyebrow", "本章目标"), element("p", "", chapter.goal));
      section.append(goal);
    }
    if (chapter.description && chapter.description.trim() !== chapter.goal?.trim())
      section.append(
        element("p", "learn-chapter-description", chapter.description),
      );
    const lessons = element("ol", "learn-lessons");
    chapter.documentIds.forEach((id, lessonIndex) => {
      const doc = documents.find((value) => value.id === id),
        row = element("li");
      row.append(
        element(
          "span",
          "learn-lesson-number",
          `${number}.${String(lessonIndex + 1).padStart(2, "0")}`,
        ),
      );
      const body = element("div", "learn-lesson-body");
      if (doc?.status === "published") {
        body.append(articleLink(id, doc.title));
        body.append(
          element("p", "", doc.description || "留下一点理解，带走一个新问题。"),
        );
        row.append(
          body,
          element(
            "span",
            state[id]?.read ? "learn-is-read" : "learn-reading-status",
            state[id]?.read
              ? "✓ 已读"
              : state[id]?.progress
                ? `已读 ${Math.round(state[id].progress)}%`
                : `${doc.readingMinutes} 分钟 →`,
          ),
        );
      } else if (doc?.status === "draft") {
        const link = element("a", "", doc.title);
        link.href = `/manage/?id=${id}`;
        body.append(
          link,
          element("p", "", "这篇文章还在生长，发布后即可进入学习路线。"),
        );
        row.append(
          body,
          element("span", "learn-reading-status", "草稿 · 去写作 ↗"),
        );
      } else {
        body.append(
          element("strong", "", "文章暂不可用"),
          element("p", "", mayEdit() ? "引用仍然保留，可在整理章节中调整。" : "它可能还没有发布，不影响读后面的。"),
        );
        row.append(body);
      }
      lessons.append(row);
    });
    if (!chapter.documentIds.length)
      section.append(
        element(
          "p",
          "learn-chapter-description",
          mayEdit() ? "这一章等待你的第一篇文章。点击「整理章节」加入已有文档，或去写作空间开始记录。" : "这一章还没有公开的文章，可以先读后面的。",
        ),
      );
    section.append(lessons);
    if (chapter.exercise?.trim()) section.append(practicePanel(path, chapter, (saved) => {
      paths = paths.map((item) => item.id === saved.id && item.version <= saved.version ? saved : item);
      renderPaths();
      renderDetail();
    }));
    if (document.documentElement.dataset.role !== "reader") section.append(practiceRecords({ path, chapter, documents, onSaved: (saved, document) => {
      paths = paths.map((item) => item.id === saved.id && item.version <= saved.version ? saved : item);
      if (document && !documents.some((item) => item.id === document.id)) documents = [...documents, document];
      renderPaths();
      renderDetail();
    } }));
    chapters.append(section);
  });
  if (!path.chapters.length)
    chapters.append(
      element("p", "learn-empty", mayEdit() ? "先画出路线：点击「整理章节」，添加第一章。" : "这条路线还没有章节，可以先看别的方向。"),
    );
  layout.append(navigation, chapters);
  root.append(overview, pathContext(path), practiceSummary, layout);
}
get("learn-create").addEventListener("click", () => editLearningPath());
get("learn-empty-create").addEventListener("click", () => editLearningPath());
get("learn-search").addEventListener("input", renderPaths);
get("learn-retry").addEventListener("click", () => void loadLearningPaths());
document.addEventListener("reading:change", () => {
  renderPaths();
  renderDetail();
});
void loadLearningPaths();
