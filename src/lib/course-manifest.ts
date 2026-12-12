import { validateLearningPath, type LearningInput } from "./learning-paths";
import type { ImportRouteDraft } from "./import-route";

type ManifestChapter = ImportRouteDraft["chapters"][number] & {
  files: string[];
  existingGuide?: string;
};
export interface CourseManifest extends Omit<LearningInput, "chapters"> {
  chapters: ManifestChapter[];
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("课程清单的章节或文章格式有误。");
  return value as Record<string, unknown>;
}

function text(value: unknown, fallback = "") {
  if (value === undefined) return fallback;
  if (typeof value !== "string")
    throw new Error("课程清单中的名称和说明需为文字。");
  return value.trim();
}

/** Parse only course metadata. Document IDs and completion flags never come from a file. */
export function parseCourseManifest(source: string): CourseManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new Error("index.json 不是有效的 JSON。");
  }
  const input = object(raw);
  if (
    !Array.isArray(input.chapters) ||
    !input.chapters.length ||
    input.chapters.length > 30
  )
    throw new Error("课程清单需要 1–30 章。");
  const used = new Set<string>();
  let guide = false;
  const chapters = input.chapters.map((entry, index) => {
    const item = object(entry);
    const existingGuide = text(item.existingGuide);
    if (
      [item.file, item.lessons, item.existingGuide].filter(
        (v) => v !== undefined,
      ).length !== 1
    )
      throw new Error("每章请选择 file、lessons 或 existingGuide 其中一种。");
    if (existingGuide) {
      if (guide || !/^[a-zA-Z0-9_-]{1,80}$/.test(existingGuide))
        throw new Error("一份课程清单只能指定一篇待关联的导读。");
      guide = true;
    }
    const entries = item.lessons ?? (existingGuide ? [] : [item]);
    if (!Array.isArray(entries) || (!entries.length && !existingGuide))
      throw new Error("请检查每章的文章清单。");
    const files = entries.map((lesson) => {
      const file = text(object(lesson).file);
      if (
        file.length > 2048 ||
        /[\\:\x00-\x1f\x7f]/.test(file) ||
        file.split("/").some((part) => !part || part.startsWith(".")) ||
        !/\.(md|markdown|txt)$/i.test(file) ||
        used.has(file)
      )
        throw new Error(
          "文章路径需为不重复的相对路径，仅支持 Markdown 和 TXT。",
        );
      used.add(file);
      return file;
    });
    return {
      id: text(item.id, `course-${index + 1}`),
      title: text(item.title),
      description: text(item.description),
      goal: text(item.goal),
      exercise: text(item.exercise),
      files,
      existingGuide,
    };
  });
  if (!used.size || used.size > 300)
    throw new Error("课程清单需要 1–300 篇文章。");
  const course: CourseManifest = {
    title: text(input.title),
    description: text(input.description),
    accent: text(input.accent, "blue") as LearningInput["accent"],
    objectives: input.objectives as string[] | undefined,
    prerequisites: input.prerequisites as string[] | undefined,
    chapters,
  };
  const invalid = validateLearningPath({
    ...course,
    chapters: chapters.map((chapter) => ({ ...chapter, documentIds: [] })),
  });
  if (invalid) throw new Error(invalid);
  return course;
}

export async function readCourseManifest(file: File) {
  if (file.size > 256 * 1024) throw new Error("课程清单超过 256 KiB。");
  return parseCourseManifest(await file.text());
}

/** Match only exact paths from the checked import receipt, never filename guesses. */
export function arrangeCourse(
  draft: ImportRouteDraft,
  course: CourseManifest,
  root: string,
) {
  const byPath = new Map(draft.lessons.map((item) => [item.path, item]));
  const lessons: ImportRouteDraft["lessons"] = [];
  const missing: string[] = [];
  const chapters = course.chapters.map(
    ({ files, existingGuide, ...chapter }) => {
      for (const file of files) {
        const path = root + file;
        const lesson = byPath.get(path);
        if (!lesson) {
          missing.push(file);
          continue;
        }
        lessons.push({ ...lesson, chapterId: chapter.id });
        byPath.delete(path);
      }
      return chapter;
    },
  );
  if (!lessons.length)
    throw new Error("清单未匹配本批可编排的文章，已保留文件夹编排。");
  const matched = lessons.length;
  for (const lesson of byPath.values())
    lessons.push({ ...lesson, chapterId: "" });
  const route: ImportRouteDraft = {
    ...draft,
    ...course,
    lessons,
    chapters,
  };
  return {
    route,
    missing,
    matched,
    guide: course.chapters.find((item) => item.existingGuide),
  };
}
