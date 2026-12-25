import { describe, expect, it } from "vitest";
import { draftSearchHref, readableSource, resultExcerpt, withoutQuotes } from "../../src/lib/search-preview";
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
  it("offers a copied name without its quotes, and leaves code characters alone", () => {
    for (const quoted of ['"http.Client"', "“http.Client”", "`http.Client`", "'http.Client'", "「http.Client」"])
      expect(withoutQuotes(quoted)).toBe("http.Client");
    expect(withoutQuotes('重试 "http.Client" 超时')).toBe("重试 http.Client 超时");
    for (const plain of ["http.Client", "don't stop", "a[0]->b", "", '""']) expect(withoutQuotes(plain)).toBeUndefined();
  });
  it("shows the words of question cards and citations instead of their code", () => {
    const id = "a".repeat(32);
    const card = '```recall {"question":"缺哪个库？","answer":"缺 \\"libcuda.so.1\\"。\\n再看日志","source":"/articles/' + id + '/#annotation-' + id + '"} ```';
    expect(resultExcerpt({ body: card, description: "", tags: [], category: "" }, "libcuda")).toBe('问题：缺哪个库？ 解释：缺 "libcuda.so.1"。 再看日志 ```');
    expect(readableSource(`见 [[${id}#passage-1-2|先看日志]]。`)).toBe("见 先看日志。");
    expect(readableSource(`…${id.slice(8)}#passage-${"c".repeat(20)}-1|先看日志]] 之后`)).toBe("…先看日志 之后");
    expect(readableSource('普通 {"a":"b"} 代码 [x](y)')).toBe('普通 {"a":"b"} 代码 [x](y)');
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
