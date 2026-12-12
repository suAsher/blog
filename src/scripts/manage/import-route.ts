import {
  jsonRequest, requestJSON, type DocumentList, type DocumentSummary,
} from "../../lib/documents";
import {
  assignImportLesson, importRouteCandidates, moveImportItem,
  proposeImportRoute, routeInput, type ImportRouteDraft, type RouteImportReport,
} from "../../lib/import-route";
import { arrangeCourse, readCourseManifest, type CourseManifest } from "../../lib/course-manifest";
import type { LearningPath } from "../../lib/learning-paths";
import "../../styles/import-route.css";

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
function action(text: string, click: () => void, label = text) {
  const button = node("button", text);
  button.type = "button";
  button.className = "button";
  button.setAttribute("aria-label", label);
  button.addEventListener("click", click);
  return button;
}
function field(label: string, input: HTMLElement) {
  const wrapper = node("label", label);
  wrapper.append(input);
  return wrapper;
}
const errorText = (error: unknown) => error instanceof Error ? error.message : "编排暂时没有完成，请重试。";

async function currentDocuments(report: RouteImportReport) {
  const candidates = importRouteCandidates(report);
  if (candidates.length > 300) throw new Error("本批超过 300 篇，请在路线页分批整理。");
  const remaining = new Set(candidates.map(item => item.id!));
  const result = new Map<string, DocumentSummary>();
  // Reuse the bounded metadata listing. Import arrangement never needs full bodies.
  for (let offset = 0; offset < 10000 && remaining.size; offset += 1000) {
    const page = await requestJSON<DocumentList>(`/api/documents?status=all&limit=1000&offset=${offset}`);
    for (const item of page.documents) {
      if (remaining.delete(item.id)) result.set(item.id, item);
    }
    if (offset + page.documents.length >= page.total || !page.documents.length)
      return [...result.values()];
  }
  if (remaining.size) throw new Error("文档目录超过本页核对预算，请在路线页手动编排。");
  return [...result.values()];
}

/** The saved report is the durable source of identity; no private draft is stored in the browser. */
export function appendImportRoute(area: HTMLElement, report: RouteImportReport, course?: CourseManifest) {
  if (!/^[a-f0-9]{32}$/.test(report.id) || !report.outcomes?.length) return;
  const section = node("section");
  section.className = "import-route";
  section.setAttribute("aria-label", "导入资料编排");
  section.setAttribute("aria-live", "off");
  const status = node("p");
  status.setAttribute("role", "status");
  const open = action("编排为学习路线", () => void load());
  open.classList.add("button-primary");
  const notice = node("p");
  const manifest = node("input");
  manifest.type = "file";
  manifest.accept = ".json";
  manifest.hidden = true;
  const select = action("选择课程清单", () => manifest.click());
  const choose = node("div");
  choose.className = "course-selection";
  choose.append(open, select, manifest);
  const showCourse = () => {
    notice.textContent = course
      ? `《${course.title}》 · 将按课程清单建议章节，确认后才会创建路线。文档保留原发布状态。`
      : "按文件夹建议章节，也可以选择本地 index.json 恢复课程清单。创建路线不会发布文章。";
    select.textContent = course ? "更换课程清单" : "选择课程清单";
    select.setAttribute("aria-label", select.textContent);
  };
  showCourse();
  manifest.addEventListener("change", async () => {
    const file = manifest.files?.[0];
    if (!file) return;
    open.disabled = select.disabled = true;
    try {
      course = await readCourseManifest(file);
      showCourse();
      status.textContent = "清单仅在本机读取。点击编排预览匹配结果。";
    } catch (error) {
      status.textContent = errorText(error);
    } finally {
      manifest.value = "";
      open.disabled = select.disabled = false;
    }
  });
  section.append(node("span", "FROM FILES TO A LEARNING PATH"),
    node("h3", "让资料有一条阅读顺序"), notice, choose, status);
  area.append(section);
  const creationKey = `import-${report.id}`;
  let draft: ImportRouteDraft | undefined;
  let form: HTMLFormElement | undefined;
  let folderDraft: ImportRouteDraft;
  let plan: ReturnType<typeof arrangeCourse> | undefined;
  const guides: DocumentSummary[] = [];
  let courseError = "";
  let usingCourse = false;

  function done(route: LearningPath) {
    if (!section.isConnected) return;
    form?.remove();
    choose.hidden = notice.hidden = true;
    status.textContent = "这份报告已编排为路线。后续调整请进入路线页；不会重复创建或覆盖已有编排。";
    const link = node("a", `打开路线：${route.title} →`);
    link.className = "button button-primary";
    link.href = `/learn/?id=${encodeURIComponent(route.id)}`;
    section.append(link);
  }
  async function existing() {
    const { paths } = await requestJSON<{ paths: (LearningPath & {creationKey?: string})[] }>("/api/learning-paths");
    return paths.find(path => path.creationKey === creationKey);
  }
  async function load() {
    open.disabled = select.disabled = true;
    status.textContent = "正在核对导入收据与文档状态…";
    try {
      const prior = await existing();
      if (prior) { done(prior); return; }
      const documents = await currentDocuments(report);
      draft = proposeImportRoute(report, documents);
      if (!section.isConnected) return;
      if (!draft.lessons.length) {
        status.textContent = "没有可编排的文档：跳过项、缺图文档、已删除文档及无法核对的记录不会自动加入。可修复后重新导入，或到路线页手动整理。";
        return;
      }
      folderDraft = draft;
      if (course) {
        const paths = draft.lessons.map(lesson => lesson.path.split("/"));
        const root = paths.every(parts => parts.length > 1 && parts[0] === paths[0][0]) ? paths[0][0] + "/" : "";
        try {
          plan = arrangeCourse(draft, course, root);
          draft = plan.route;
          usingCourse = true;
          if (plan.guide) {
            const imported = new Set(documents.map(doc => doc.id));
            for (let offset = 0; offset < 10000; offset += 1000) {
              const page = await requestJSON<DocumentList>(`/api/documents?status=published&limit=1000&offset=${offset}`);
              guides.push(...page.documents.filter(doc => !imported.has(doc.id)));
              if (!page.documents.length || offset + page.documents.length >= page.total) break;
            }
          }
        } catch (error) {
          courseError = errorText(error);
        }
      }
      choose.hidden = notice.hidden = true;
      render();
    } catch (error) {
      status.textContent = errorText(error);
    } finally {
      open.disabled = select.disabled = false;
    }
  }
  function render(focusKey?: string) {
    if (!draft || !section.isConnected) return;
    form?.remove();
    form = node("form");
    form.className = "import-route-form";
    form.addEventListener("submit", event => { event.preventDefault(); void save(); });
    if (courseError) form.append(node("p", courseError));
    if (plan) {
      const preview = node("div");
      preview.className = "course-preview";
      const switchMode = action(usingCourse ? "按文件夹编排" : "按课程清单编排", () => {
        if (usingCourse) {
          plan!.route = draft!;
          draft = folderDraft;
        } else {
          folderDraft = draft!;
          draft = plan!.route;
        }
        usingCourse = !usingCourse;
        render();
      });
      if (usingCourse) {
        const count = draft.chapters.filter(chapter => chapter.exercise).length;
        preview.append(node("strong", `清单匹配 ${plan.matched} 篇 · ${count} 项实践`));
        if (plan.missing.length) preview.append(node("p", `未匹配或已跳过 · ${plan.missing.join("、")}`));
        for (const [label, lines] of [["课程目标", draft.objectives], ["先修知识", draft.prerequisites]] as const) {
          if (!lines?.length) continue;
          const details = node("details");
          details.append(node("summary", label), ...lines.map(line => node("p", line)));
          preview.append(details);
        }
        const guide = plan.guide;
        if (guide) {
          const picker = node("select");
          picker.add(new Option("暂不关联，空章不会保存", ""));
          picker.setAttribute("aria-label", "关联已发布的导读");
          for (const doc of guides) picker.add(new Option(doc.title, doc.id));
          picker.value = draft.guide?.documentId || "";
          picker.addEventListener("change", () => {
            draft!.guide = picker.value ? {chapterId:guide.id, documentId:picker.value} : undefined;
          });
          preview.append(field(`${guide.title} · 关联已发布的导读`, picker));
          if (!guides.length) preview.append(node("p", "暂无可关联的已发布文章。你也可以在下方为序章指定本批资料。"));
        }
      }
      preview.append(switchMode);
      form.append(preview);
    }
    const title = node("input");
    title.value = draft.title;
    title.maxLength = 160;
    title.required = true;
    title.addEventListener("input", () => { draft = { ...draft!, title: title.value }; });
    const description = node("textarea");
    description.value = draft.description;
    description.maxLength = 4000;
    description.rows = 2;
    description.addEventListener("input", () => { draft = { ...draft!, description: description.value }; });
    form.append(field("新路线名称", title), field("路线说明（可选）", description));
    const chapters = node("div");
    chapters.className = "import-route-chapters";
    draft.chapters.forEach((chapter, index) => {
      const row = node("div");
      row.className = "import-route-chapter";
      const name = node("input");
      name.value = chapter.title;
      name.maxLength = 160;
      name.setAttribute("aria-label", `章节 ${index + 1} 名称`);
      name.addEventListener("input", () => {
        draft = { ...draft!, chapters: draft!.chapters.map(item => item.id === chapter.id ? { ...item, title: name.value } : item) };
        form?.querySelectorAll<HTMLOptionElement>("option").forEach(option => {
          if (option.value === chapter.id) option.textContent = name.value || "未命名章节";
        });
      });
      row.append(node("strong", String(index + 1).padStart(2, "0")), name);
      for (const [direction, text] of [[-1, "上移"], [1, "下移"]] as const) {
        const move = action(text, () => {
          const selected = draft!.chapters.find(item => item.id === chapter.id)!;
          draft = { ...draft!, chapters: moveImportItem(draft!.chapters, selected, direction) };
          render(`${chapter.id}-${direction}`);
        }, `章节 ${index + 1} ${text}`);
        move.disabled = index + direction < 0 || index + direction >= draft!.chapters.length;
        move.dataset.focusKey = `${chapter.id}-${direction}`;
        row.append(move);
      }
      if (chapter.description || chapter.goal || chapter.exercise) {
        const summary = node("div");
        summary.className = "course-chapter-info";
        if (chapter.description) summary.append(node("p", chapter.description));
        if (chapter.goal) summary.append(node("p", "目标 · " + chapter.goal));
        if (chapter.exercise) summary.append(node("p", "实践 · " + chapter.exercise));
        row.append(summary);
      }
      chapters.append(row);
    });
    form.append(node("h4", "01 / 整理章节"), chapters, action("添加一个章节", () => {
      if (draft!.chapters.length >= 30) { status.textContent = "每条路线最多 30 章，可合并文档归属后保存。"; return; }
      draft = { ...draft!, chapters: [...draft!.chapters, {id: crypto.randomUUID(), title:"新章节"}] };
      render();
      const names = form?.querySelectorAll<HTMLInputElement>(".import-route-chapter input");
      names?.[names.length - 1]?.focus();
    }));
    form.append(node("h4", "02 / 安排文章"), node("p", "选择同一章节可合并资料。「不加入」会保留文档。空章和对应实践不会保存。"));
    const lessons = node("div");
    lessons.className = "import-route-lessons";
    draft.lessons.forEach((lesson, index) => {
      const row = node("div");
      row.className = "import-route-lesson";
      row.dataset.routeDocument = lesson.id;
      const heading = node("div");
      heading.append(node("strong", lesson.title), node("code", lesson.path));
      const select = node("select");
      select.setAttribute("aria-label", `章节归属：${lesson.path}`);
      select.add(new Option("不加入本路线", ""));
      draft!.chapters.forEach(chapter => select.add(new Option(chapter.title || "未命名章节", chapter.id)));
      select.value = lesson.chapterId;
      select.addEventListener("change", () => { draft = assignImportLesson(draft!, lesson.id, select.value); });
      const moves = node("div");
      moves.className = "import-route-moves";
      for (const [direction, text] of [[-1,"上移"],[1,"下移"]] as const) {
        const move = action(text, () => {
          const selected = draft!.lessons.find(item => item.id === lesson.id)!;
          draft = { ...draft!, lessons: moveImportItem(draft!.lessons, selected, direction) };
          render(`${lesson.id}-${direction}`);
        }, `${lesson.title} ${text}`);
        move.disabled = index + direction < 0 || index + direction >= draft!.lessons.length;
        move.dataset.focusKey = `${lesson.id}-${direction}`;
        moves.append(move);
      }
      row.append(heading, select, moves);
      lessons.append(row);
    });
    const submit = node("button", "确认创建学习路线");
    submit.type = "submit";
    submit.className = "button button-primary";
    const total = node("p");
    total.setAttribute("aria-live", "polite");
    const summary = () => {
      const ids = new Set(draft!.lessons.map(item => item.chapterId).filter(Boolean));
      if (draft!.guide) ids.add(draft!.guide.chapterId);
      const active = draft!.chapters.filter(item => ids.has(item.id));
      const exercises = active.filter(item => item.exercise).length;
      total.textContent = `将创建 ${active.length} 章，包含 ${exercises} 项实践。空章不会保存。`;
    };
    form.addEventListener("change", summary);
    summary();
    form.append(lessons, total, submit);
    status.textContent = `${draft.lessons.length} 篇可编排文档${draft.excluded ? `；${draft.excluded} 项因跳过、重复、缺图或不可用而排除` : ""}。关闭窗口后可从最近导入报告重新开始。`;
    section.append(form);
    if (focusKey) {
      const controls = [...form.querySelectorAll<HTMLButtonElement>("[data-focus-key]")];
      const target = controls.find(button => button.dataset.focusKey === focusKey);
      if (target && !target.disabled) target.focus();
      else (target?.parentElement?.querySelector<HTMLButtonElement>("button:not(:disabled)") || title).focus();
    }
  }
  async function save() {
    if (!draft || !form) return;
    let value;
    try { value = routeInput(draft); }
    catch (error) { status.textContent = errorText(error); return; }
    const controls = [...form.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>("input, button, select, textarea")];
    const states = controls.map(control => control.disabled);
    controls.forEach(control => { control.disabled = true; });
    status.textContent = "正在保存路线，文档正文不会改变…";
    try {
      // Reopening a report or retrying a lost response must recover its existing route.
      const prior = await existing();
      if (prior) { done(prior); return; }
      const result = await requestJSON<LearningPath>("/api/learning-paths", jsonRequest("POST", value));
      done(result);
    } catch (error) {
      status.textContent = `${errorText(error)} 当前编排仍保留；重试会先检查是否已创建，不会覆盖其他路线。`;
    } finally {
      controls.forEach((control, index) => { control.disabled = states[index]; });
    }
  }
}
