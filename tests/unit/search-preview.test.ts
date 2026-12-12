import { describe, expect, it } from "vitest";
import { draftSearchHref, resultExcerpt } from "../../src/lib/search-preview";
import { highlightSegments } from "../../src/lib/commands";

describe("search result context", () => {
  const doc = {
    body: "前文".repeat(100) + "向上取整 KV#1" + "后文".repeat(100),
    description: "摘要里的内容",
    tags: ["推理服务"],
  };

  it("shows a bounded body hit even when the first token is only in metadata", () => {
    const excerpt = resultExcerpt(doc, "推理 向上取整");
    expect(excerpt).toContain("向上取整");
    expect(excerpt.length).toBeLessThan(120);
    expect(resultExcerpt(doc, "摘要")).toBe(doc.description);
    expect(resultExcerpt(doc, "推理")).toBe("#推理服务");
    expect(resultExcerpt(doc, "")).toBe(doc.description);
    expect(resultExcerpt(doc, "标题命中")).toBe(doc.description);
  });
  it("preserves programming punctuation and highlights fullwidth query matches", () => {
    const excerpt = resultExcerpt(doc, "Ｋｖ＃1");
    expect(highlightSegments(excerpt, "ｋｖ＃1").filter(part => part.match)).toEqual([{text:"KV#1",match:true}]);
  });
  it("keeps draft keywords literal when opening the writing workspace", () => {
    const url = new URL(draftSearchHref("  Q&A #1+?  "), "https://example.test");
    expect(url.pathname).toBe("/manage/");
    expect(url.searchParams.get("q")).toBe("Q&A #1+?");
    expect(url.searchParams.get("status")).toBe("draft");
  });
});
