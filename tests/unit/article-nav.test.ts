import { describe, expect, it } from "vitest";
import { isEditionNote, isNavigation, isRunLine, isWayBack } from "../../src/lib/article-nav";

const link = (text: string, id = "x") => ({ text, id });

describe("lines that only lead around", () => {
  it("recognises contents links and the page's own neighbours", () => {
    expect(isNavigation("研习室总入口 · 本册目录 · 实验 · 代码与样本 · 第 7 周", ["研习室总入口", "本册目录", "实验", "代码与样本", "第 7 周"].map((text) => link(text)), [])).toBe(true);
    expect(isNavigation("上一篇 · 02-01 第一张图\n", [link("上一篇 · 02-01 第一张图", "a")], ["a", "b"])).toBe(true);
    expect(isNavigation("知识地图 · ← 02-01 · 02-03 →", [link("知识地图"), link("02-01", "a"), link("02-03", "b")], ["a", "b"])).toBe(true);
  });
  it("drops the steps of a book only where the page keeps its own order", () => {
    const row = [link("全书首页"), link("全章地图"), link("Lab G"), link("11-05", "a"), link("11-07", "b")];
    expect(isNavigation("全书首页 · 全章地图 · Lab G · ← 11-05 · 11-07 →", row, [])).toBe(false);
    expect(isNavigation("全书首页 · 全章地图 · Lab G · ← 11-05 · 11-07 →", row, [], true)).toBe(true);
    expect(isNavigation("下一篇 · 另一册", [link("下一篇 · 另一册", "c")], [], true)).toBe(true);
    expect(isNavigation("关联阅读 · 10-04 先换算单位", [link("10-04 先换算单位", "d")], [], true)).toBe(false);
  });
  it("keeps what says something of its own", () => {
    expect(isNavigation("上一篇 · 另一条路线", [link("上一篇 · 另一条路线", "c")], ["a", "b"])).toBe(false);
    expect(isNavigation("参考 官方文档", [link("官方文档")], [])).toBe(false);
    expect(isNavigation("先读 知识地图，再做题", [link("知识地图")], [])).toBe(false);
    expect(isNavigation("回到本篇文件清单", [link("回到本篇文件清单", "")], [])).toBe(false);
    expect(isNavigation("只有文字", [], [])).toBe(false);
  });
  it("tells a way back, an edition note and a command apart from prose", () => {
    expect(isWayBack("返回分章目录　·　第 40 章 · 第 3 节", [link("返回分章目录")])).toBe(true);
    expect(isWayBack("返回分章目录以前，先核对输出。", [link("返回分章目录")])).toBe(false);
    expect(isEditionNote("基础设施 · GPU 节点 · v1.0 · 2026-12-16")).toBe(true);
    expect(isEditionNote("模块 3 · 深度 A · v1.2（2026-12-16）")).toBe(true);
    expect(isEditionNote("资料核验与修订日期：2026-12-16。本文用于学习。")).toBe(false);
    expect(isRunLine("第 40 章 · 综合实战　·　go run main.go")).toBe(true);
    expect(isRunLine("第 40 章讲了什么")).toBe(false);
  });
});
