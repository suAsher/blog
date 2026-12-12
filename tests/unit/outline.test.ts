import { describe, expect, it } from "vitest";
import { ArticleOutline } from "../../src/scripts/manage/outline-model";

describe("Markdown outline", () => {
  it("moves full subtrees, retains the introduction, spacing and no final newline", () => {
    const intro = "开场\n\n";
    const first = "## A\n\n正文\n\n### A1\n\n子节\n#### A11";
    const second = "## B\n\n### B1\n\n末尾";
    const source = intro + first + "\n\n" + second;
    const outline = new ArticleOutline(source);
    const [a, a1, a11, b, b1] = outline.items;
    expect(outline.result().value).toBe(source);
    expect(outline.move(a, a11, true)).toBe(false);
    expect(outline.move(a1, b1, false)).toBe(false);
    expect(outline.move(a, b1, true)).toBe(true);
    expect(outline.result(a)).toEqual({
      value: intro + second + "\n\n" + first,
      caret: (intro + second + "\n\n").length,
    });
    expect(outline.undo()).toBe(a);
    expect(outline.result().value).toBe(source);
    expect(outline.undo(true)).toBe(a);
    expect(outline.items.map((s) => s.title)).toEqual([
      "B",
      "B1",
      "A",
      "A1",
      "A11",
    ]);
    expect(outline.adjacent(a, -1)).toBe(b);
  });

  it("distinguishes repeated titles and supports Setext and CRLF", () => {
    const a = "重复\r\n----\r\n\r\n第一";
    const b = "## 重复\r\n\r\n第二";
    const outline = new ArticleOutline(
      "# 目录\r\n\r\n" + a + "\r\n\r\n" + b + "\r\n",
    );
    const [, first, second] = outline.items;
    outline.move(second, first, false);
    expect(outline.result().value).toBe(
      "# 目录\r\n\r\n" + b + "\r\n\r\n" + a + "\r\n",
    );
  });

  it("ignores code, HTML comments, list and quote headings", () => {
    const source = [
      "## 示例",
      "",
      "````md",
      "## 演示",
      "```",
      "### 代码",
      "````",
      "",
      "~~~",
      "## 不是标题",
      "~~~",
      "",
      "    ## 缩进代码",
      "",
      "> # 引用",
      "",
      "- ### 列表",
      "",
      "<!--",
      "# 注释",
      "-->",
      "",
      "## 总结",
    ].join("\n");
    const outline = new ArticleOutline(source);
    expect(outline.items.map((item) => item.title)).toEqual(["示例", "总结"]);
    expect(outline.result().value).toBe(source);
  });

  it("rejects moves that would swallow headings inside an unclosed fence", () => {
    const model = new ArticleOutline("## A\n\n## B\n\n~~~md\n## demo");
    const [a, b] = model.items;
    model.move(b, a, false);
    expect(() => model.result()).toThrow(/标题边界/);
    model.undo();
    expect(model.result().value).toContain("## B\n\n~~~md");
  });

  it("preserves nested moves on undo and discards stale redo on a different move", () => {
    const model = new ArticleOutline("# A\n### 1\n### 2\n### 3\n# B\n");
    const [a, one, two, three, b] = model.items;
    model.move(one, two, true);
    model.move(a, b, true);
    expect(model.result().value).toBe("# B\n# A\n### 2\n### 1\n### 3\n");
    model.undo();
    expect(model.canRedo).toBe(true);
    model.move(three, two, false);
    expect(model.canRedo).toBe(false);
    expect(model.result().value).toBe("# A\n### 3\n### 2\n### 1\n# B\n");
  });

  it("keeps documents without sections intact", () => {
    const model = new ArticleOutline("正文，只有 # 内联标记。");
    expect(model.items).toEqual([]);
    expect(model.result()).toEqual({
      value: "正文，只有 # 内联标记。",
      caret: 0,
    });
  });
});
