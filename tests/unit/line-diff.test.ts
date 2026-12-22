import { describe, expect, it } from "vitest";
import { diffLines, type DiffLine } from "../../src/lib/line-diff";

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `第 ${i + 1} 行`);
const changed = (lines: DiffLine[]) => lines.filter((line) => line.kind === "added" || line.kind === "removed");

describe("line differences", () => {
  it("lists changes thousands of lines apart and folds the rest", () => {
    const before = numbered(6000);
    const after = [...before];
    after[3823] = "第 3824 行，已改";
    after[4654] = "第 4655 行，已改";
    const diff = diffLines(before.join("\n"), after.join("\n"));
    expect(diff).toMatchObject({ changes: 2, added: 2, removed: 2, unlisted: 0, truncated: false });
    expect(changed(diff.lines).map((line) => line.text)).toEqual(["第 3824 行", "第 3824 行，已改", "第 4655 行", "第 4655 行，已改"]);
    expect(diff.lines.filter((line) => line.kind === "gap")).toEqual([
      { kind: "gap", text: "", count: 3820, next: 3821 },
      { kind: "gap", text: "", count: 824, next: 4652 },
      { kind: "gap", text: "", count: 1342, next: 0 },
    ]);
  });

  it("marks only the characters that changed, without splitting an emoji", () => {
    const [removed, added] = changed(diffLines("依据 [文档](https://a.test/old)。", "依据 [文档](https://a.test/new)。").lines);
    const part = (line: DiffLine) => ("mark" in line && line.mark ? line.text.slice(...line.mark) : null);
    expect([part(removed), part(added)]).toEqual(["old", "new"]);
    const emoji = changed(diffLines("保留的文字😀尾部", "保留的文字😁尾部").lines).map(part);
    expect(emoji).toEqual(["😀", "😁"]);
    expect(changed(diffLines("完全不同", "another line").lines).map(part)).toEqual([null, null]);
  });

  it("shows a late change inside a very long paragraph", () => {
    const text = "很长的段落。".repeat(1000);
    const diff = diffLines(text + "旧结论", text + "新结论");
    expect(changed(diff.lines).map((line) => line.text.slice(-3))).toEqual(["旧结论", "新结论"]);
    expect(changed(diff.lines).every((line) => line.text.length <= 2000 && line.text.startsWith("…"))).toBe(true);
    expect(diff.truncated).toBe(false);
  });

  it("says how many changed lines are not listed", () => {
    const diff = diffLines("", numbered(1000).join("\n"));
    expect(diff.lines).toHaveLength(800);
    expect(diff).toMatchObject({ added: 1000, removed: 1, truncated: true });
    expect(diff.unlisted + changed(diff.lines).length).toBe(1001);
  });

  it("stays quick when a large document is rewritten", () => {
    const before = numbered(20000).join("\n");
    const after = numbered(20000).map((line) => line + "改").join("\n");
    const started = performance.now();
    expect(diffLines(before, after)).toMatchObject({ added: 20000, removed: 20000, truncated: true });
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("reconstructs both sides for arbitrary edits", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 400; round++) {
      const make = () => Array.from({ length: random(9) }, () => "abcd"[random(4)]);
      const [a, b] = [make().join("\n"), make().join("\n")];
      const { lines } = diffLines(a, b);
      if (lines.some((line) => line.kind === "gap")) continue;
      const side = (skip: string) => lines.filter((line) => line.kind !== skip).map((line) => line.text).join("\n");
      expect([side("added"), side("removed")]).toEqual([a, b]);
    }
  });
});
