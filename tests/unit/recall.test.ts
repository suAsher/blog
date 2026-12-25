import { describe, expect, it } from "vitest";
import { parseRecall, readRecallFields, recallBlocks, recallDefinition, recallNoteContent } from "../../src/lib/recall";

const source = `/articles/${"a".repeat(32)}/#annotation-${"b".repeat(32)}`;
const card = { question: "为什么请求会排队？", answer: "服务槽忙时等待。", source };

describe("editing cards without writing JSON", () => {
  it("finds every card with its range and skips examples inside other fences", () => {
    const body = JSON.stringify(card);
    const text = `开头\n\n\`\`\`recall\n${body}\n\`\`\`\n\n\`\`\`\`md\n\`\`\`recall\n{}\n\`\`\`\n\`\`\`\`\n\n~~~recall\n{"a":\n1}\n~~~\n\n\`\`\`recall\n未结束`;
    const blocks = recallBlocks(text);
    expect(blocks.map((block) => [block.body, block.line])).toEqual([[body, 3], ['{"a":\n1}', 13]]);
    for (const block of blocks) expect(text.slice(block.start, block.end)).toBe(block.body);
    expect(recallBlocks("```recall\n```")[0].body).toBe("");
  });
  it("recovers a card whose answer got plain quotes, line breaks or a Windows path", () => {
    const broken = `{"question":"缺哪个库？","answer":"缺 "libcuda.so.1"，见 C:\\Users\\x。\n第二行","source":"${source}"}`;
    expect(() => parseRecall(broken)).toThrow("JSON");
    const fields = readRecallFields(broken)!;
    expect(fields).toEqual({ question: "缺哪个库？", answer: '缺 "libcuda.so.1"，见 C:\\Users\\x。\n第二行'.replace("\\\\", "\\").replace("\\\\", "\\"), source });
    expect(parseRecall(recallDefinition(fields))).toEqual(fields);
    expect(readRecallFields("完全不是卡片")).toBeUndefined();
    expect(readRecallFields("[]")).toBeUndefined();
  });
  it("writes valid definitions, drops an emptied source and still enforces the limits", () => {
    expect(recallDefinition({ question: " 问 ", answer: "多行\n报错：\"x\"", source: " " })).toBe('{"question":"问","answer":"多行\\n报错：\\"x\\""}');
    expect(() => recallDefinition({ question: "", answer: "a" })).toThrow();
    expect(() => recallDefinition({ question: "q", answer: "a", source: "https://example.com" })).toThrow("来源");
  });
});

describe("bounded recall cards", () => {
  it("accepts plain text and an optional internal citation", () => {
    expect(parseRecall(JSON.stringify(card))).toEqual(card);
    expect(parseRecall('{"question":"问题","answer":"解释"}')).toEqual({
      question: "问题", answer: "解释",
    });
  });

  it.each(["{", "null", "[]", '"card"'])('rejects malformed objects: %s', (raw) => {
    expect(() => parseRecall(raw)).toThrow();
  });

  it.each([
    { script: "alert(1)" }, { question: " " }, { answer: "" },
    { question: null }, { answer: 2 }, { source: null },
    { question: "字".repeat(401) }, { answer: "a".repeat(4001) },
  ])("rejects unsupported fields and invalid text budgets", (patch) => {
    expect(() => parseRecall(JSON.stringify({ ...card, ...patch }))).toThrow();
  });

  it.each([
    "javascript:alert(1)", "https://example.com/", "//example.com/", "/login/",
    "/articles/../login/", `/articles/${"a".repeat(32)}/?next=https://example.com`,
    `/articles/${"a".repeat(32)}/#other`, `/articles/${"a".repeat(32)}/\n`,
  ])("rejects non-citation URLs: %s", (url) => {
    expect(() => parseRecall(JSON.stringify({ ...card, source: url }))).toThrow();
  });

  it("enforces UTF-8 bytes independently from character counts", () => {
    expect(() => parseRecall(JSON.stringify({
      question: "问".repeat(400), answer: "答".repeat(4000),
    }))).toThrow(/12 KiB/);
    expect(parseRecall(JSON.stringify({
      question: "😀".repeat(400), answer: "ok",
    })).question).toHaveLength(800);
  });

  it("keeps HTML literal and safely fences newlines and backticks", () => {
    const annotation = { id: "b".repeat(32), documentId: "a".repeat(32) };
    const note = recallNoteContent(annotation, "问题", "```\n<script>bad()</script>", "2026-10-31");
    expect(note.kind).toBe("note");
    expect(note.related).toEqual([annotation.documentId]);
    expect(note.source.match(/^```/gm)).toHaveLength(2);
    const raw = note.source.split("\n")[1];
    expect(parseRecall(raw).answer).toBe("```\n<script>bad()</script>");
    expect(parseRecall(raw).source).toBe(source);
  });

  it("refuses invalid annotation identifiers", () => {
    expect(() => recallNoteContent({ id: "../bad", documentId: "a".repeat(32) },
      "问题", "答案", "2026-10-31")).toThrow();
  });

  it("keeps multiline questions in the card but normalizes the document title", () => {
    const note = recallNoteContent({ id: "b".repeat(32), documentId: "a".repeat(32) },
      "第一问\n第二问", "解释", "2026-10-31");
    expect(note.title).toBe("问题卡 · 第一问 第二问");
    expect(parseRecall(note.source.split("\n")[1]).question).toBe("第一问\n第二问");
  });
});
