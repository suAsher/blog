import { describe, expect, it } from "vitest";
import { describeStatus, parseCitations, passageURL, type AiStatus } from "../../src/lib/ai";

describe("parseCitations", () => {
  it("turns in-range [n] markers into citations", () => {
    expect(parseCitations("GMP 模型 [1]，抢占调度 [2][3]。", 3)).toEqual([
      { type: "text", text: "GMP 模型 " },
      { type: "cite", index: 1 },
      { type: "text", text: "，抢占调度 " },
      { type: "cite", index: 2 },
      { type: "cite", index: 3 },
      { type: "text", text: "。" },
    ]);
  });

  it("keeps invented or out-of-range markers as literal text", () => {
    expect(parseCitations("见 [0] 与 [9] 以及 [x]", 2)).toEqual([
      { type: "text", text: "见 [0] 与 [9] 以及 [x]" },
    ]);
  });
});

describe("passageURL", () => {
  it("links to the reader anchor", () => {
    expect(passageURL({ id: "a".repeat(32), anchor: "passage-0123abcd-1" })).toBe(
      `/articles/${"a".repeat(32)}/#passage-0123abcd-1`,
    );
  });

  it("never builds a link from untrusted id or anchor text", () => {
    expect(passageURL({ id: "../../manage", anchor: "x\" onclick=1" })).toBe("/articles//");
  });
});

describe("describeStatus", () => {
  const base: AiStatus = { enabled: true, chat: true, chunks: 12, documents: 3, indexing: false, truncated: false, pending: 0 };
  it("explains disabled, indexing and partial states", () => {
    expect(describeStatus({ ...base, enabled: false })).toContain("AI_BASE_URL");
    expect(describeStatus({ ...base, indexing: true, pending: 5 })).toContain("还剩 5 段");
    expect(describeStatus({ ...base, chat: false, truncated: true })).toMatch(/容量上限.*仅提供语义检索/);
    expect(describeStatus(base)).toBe("已索引 3 篇已发布文档、12 个段落");
  });
});
