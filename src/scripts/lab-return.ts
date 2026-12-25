import { requestJSON } from "../lib/documents";
import type { LearningPath } from "../lib/learning-paths";

/** Opened from a chapter: lead back to that chapter instead of the first route. */
async function linkBack() {
  const link = document.querySelector<HTMLAnchorElement>("#lab-return");
  const params = new URLSearchParams(location.search);
  const pathId = params.get("path") || "";
  const chapterId = params.get("chapter") || "";
  if (!link || !/^[a-f0-9]{32}$/.test(pathId) || !/^[a-zA-Z0-9_-]{1,80}$/.test(chapterId)) return;
  link.href = `/learn/?id=${pathId}#chapter-${chapterId}`;
  link.textContent = "← 返回原章节";
  try {
    const path = await requestJSON<LearningPath>(`/api/learning-paths/${pathId}`);
    const index = path.chapters.findIndex((chapter) => chapter.id === chapterId);
    if (index < 0) {
      link.href = `/learn/?id=${pathId}`;
      link.textContent = `← 返回「${path.title}」`;
    } else link.textContent = `← 返回第 ${index + 1} 章 · ${path.chapters[index].title}`;
  } catch {
    /* The address already leads back; only its name is missing. */
  }
}
void linkBack();
