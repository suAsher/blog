import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  parseCourseManifest,
  arrangeCourse,
  readCourseManifest,
} from "../../src/lib/course-manifest";
import { proposeImportRoute, routeInput } from "../../src/lib/import-route";

const id = (i: number) => i.toString(16).padStart(32, "0");
const read = (dir: string) =>
  parseCourseManifest(readFileSync(`examples/${dir}/index.json`, "utf8"));
function draft(paths: string[]) {
  const imported = paths.map((title, i) => ({
    id: id(i),
    title,
    status: "draft",
  }));
  const outcomes = imported.map((item) => ({
    id: item.id,
    path: "folder/" + item.title,
    status: "create",
  }));
  return proposeImportRoute(
    { id: id(100), imported, outcomes, unresolvedImages: [] },
    imported,
  );
}

describe("local course manifests", () => {
  it("recovers sequence, goals and assignments without inventing the introductory article", () => {
    const course = read("ai-infrastructure");
    const files = course.chapters.flatMap((item) => item.files);
    const arranged = arrangeCourse(
      draft([...files.reverse(), "README.md"]),
      course,
      "folder/",
    );
    expect(arranged.matched).toBe(6);
    expect(arranged.missing).toEqual([]);
    const result = routeInput(arranged.route);
    expect(result.chapters).toHaveLength(6);
    expect(result.chapters[0].documentIds).toEqual([id(5)]);
    expect(result.chapters[2].exercise).toContain("预留");
    expect(result.objectives).toEqual(course.objectives);
    expect(result.prerequisites).toEqual(course.prerequisites);
    expect(result.accent).toBe("violet");
    expect(result.chapters[0]).not.toHaveProperty("files");
    const intro = { chapterId: arranged.guide!.id, documentId: id(55) };
    const linked = routeInput({ ...arranged.route, guide: intro });
    expect(linked.chapters).toHaveLength(7);
    expect(linked.chapters[0].documentIds).toEqual([intro.documentId]);
    expect(linked.chapters[0]).not.toHaveProperty("existingGuide");
  });
  it("accepts all eight multi-lesson curricula and preserves their descriptions", () => {
    const folders = readdirSync("examples/learning", {
      withFileTypes: true,
    }).filter((item) => item.isDirectory());
    const courses = folders
      .filter((item) => item.name !== "checks")
      .map((folder) => read("learning/" + folder.name));
    expect(courses).toHaveLength(8);
    for (const course of courses) {
      const files = course.chapters.flatMap((item) => item.files);
      const value = routeInput(
        arrangeCourse(draft(files), course, "folder/").route,
      );
      expect(value.chapters).toHaveLength(course.chapters.length);
      expect(value.chapters[0].description).toBe(
        course.chapters[0].description,
      );
      expect(value.chapters.flatMap((chapter) => chapter.documentIds)).toEqual(
        files.map((_, i) => id(i)),
      );
    }
  });
  it("excludes missing or mismatched files, ignores arbitrary IDs and never reads outside a receipt", () => {
    const course = parseCourseManifest(
      JSON.stringify({
        title: "课程",
        chapters: [
          {
            title: "章节",
            lessons: [{ file: "a.md" }, { file: "b.md" }],
            documentIds: [id(55)],
            practiceDocumentIds: [id(45)],
            practiced: true,
          },
        ],
      }),
    );
    const source = draft(["a.md", "sub/b.md"]);
    const value = arrangeCourse(source, course, "folder/");
    expect(value.missing).toEqual(["b.md"]);
    expect(routeInput(value.route).chapters[0]).toEqual({
      id: "course-1",
      title: "章节",
      description: "",
      goal: "",
      exercise: "",
      documentIds: [id(0)],
    });
    expect(() => arrangeCourse(source, course, "")).toThrow("未匹配");
  });
  it("rejects unsafe, malformed or oversized entries", async () => {
    const valid = { title: "内容", file: "a.md" };
    for (const entry of [
      { file: "../path.md" },
      { file: "/abs.md" },
      { file: "a.png" },
      { file: "evil\\a.md" },
      { title: "" },
      { goal: "多".repeat(801) },
      { id: "../bad" },
      { lessons: [] },
    ]) {
      expect(() =>
        parseCourseManifest(
          JSON.stringify({ title: "课程", chapters: [{ ...valid, ...entry }] }),
        ),
      ).toThrow();
    }
    expect(() =>
      parseCourseManifest(
        JSON.stringify({ title: "课程", chapters: [valid, valid] }),
      ),
    ).toThrow();
    expect(() => parseCourseManifest("[")).toThrow();
    await expect(
      readCourseManifest({ size: 256 * 1024 + 1 } as File),
    ).rejects.toThrow("256");
  });
});
