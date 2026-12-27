import { describe, expect, it } from "vitest";
import {
  parseCodeCaption,
  isChapterPlace,
  summaryRepeats,
  titleParts,
} from "../../src/lib/editorial-reader";

describe("editorial reading metadata", () => {
  it("accepts a visible bounded filename and explicit line ranges", () => {
    expect(parseCodeCaption("代码文件：main.go；重点行：2-4。", 10)).toEqual({
      filename: "main.go",
      highlights: [2, 3, 4],
    });
    expect(parseCodeCaption("代码文件：main.go；重点行：2-4,8", 10)).toEqual({
      filename: "main.go",
      highlights: [2, 3, 4, 8],
    });
    expect(parseCodeCaption("代码文件：demo/main.py", 3)).toEqual({
      filename: "demo/main.py",
      highlights: [],
    });
  });
  it("does not treat arbitrary paragraphs as code controls or accept unsafe paths", () => {
    for (const value of [
      "普通段落",
      "代码文件：../../secret",
      "代码文件：<img>.go",
      "代码文件：x.go；重点行：1-99999",
    ]) {
      expect(parseCodeCaption(value, 8)).toBeNull();
    }
  });
  it("bounds its line and caption budget", () => {
    expect(parseCodeCaption("代码文件：x.go；重点行：0,9", 8)).toBeNull();
    expect(parseCodeCaption("代码文件：" + "x".repeat(200), 8)).toBeNull();
  });
  it("splits a course title without losing a character", () => {
    expect(titleParts("Go 100｜重试之前，先决定哪些结果可以再试")).toEqual({
      kicker: "Go 100", headline: "重试之前，先决定哪些结果可以再试", number: "100",
    });
    expect(titleParts("Kafka 消费组与 offset 详解｜账单会多算一笔吗？").number).toBe("");
    expect(titleParts("GB300 实测｜八百").number).toBe("");
    for (const whole of ["没有分隔的标题", "｜只有后半", "只有前半｜", "长".repeat(41) + "｜后半"])
      expect(titleParts(whole)).toEqual({ kicker: "", headline: whole, number: "" });
  });
  it("hides a summary only when the text opens with it", () => {
    const opening = "返回分章目录 · 第 20 章 GET 查询遇到短暂繁忙，可以在预算内再查一次。找不到任务时处理策略不同。";
    expect(summaryRepeats("GET 查询遇到短暂繁忙，可以在预算内再查一次。", opening)).toBe(true);
    expect(summaryRepeats("把一笔用量账单的外部写入与消费进度分开。", opening)).toBe(false);
    expect(summaryRepeats("", opening)).toBe(true);
  });
  it("recognises only the line that courses start with", () => {
    expect(isChapterPlace("返回分章目录 · 第 20 章 · 第 5 节")).toBe(true);
    expect(isChapterPlace("返回分章目录之后，第 20 章会讲到重试。")).toBe(false);
  });
});
