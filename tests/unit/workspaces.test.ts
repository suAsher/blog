import { describe, expect, it } from "vitest";
import {
  comparisonSelection,
  workspaceDocumentChoices,
  emptyWorkspace,
  moveDocument,
  removeDocument,
  validateWorkspace,
  boundedPosition,
  mergeWorkspace,
  resolveWorkspaceDocuments,
} from "../../src/lib/workspaces";
import type { DocumentSummary } from "../../src/lib/documents";

const a = "a".repeat(32),
  b = "b".repeat(32),
  c = "c".repeat(32);
describe("topic workspace state", () => {
  it("selects distinct published articles when a second candidate is added", () => {
    expect(comparisonSelection([a, b], [a, a])).toEqual([a, b]);
    expect(comparisonSelection([a, b, c], [c, b])).toEqual([c, b]);
    expect(comparisonSelection([a], [c, b])).toEqual([a, a]);
    expect(comparisonSelection([], [a, b])).toEqual(["", ""]);
  });
  it("uses published metadata for published choices while retaining clearly labeled drafts", () => {
    const live = [
      {
        id: a,
        title: "Working secret",
        status: "published",
        version: 3,
        hasUnpublishedChanges: true,
      },
      { id: b, title: "Draft idea", status: "draft" },
    ] as DocumentSummary[];
    const published = [
      { id: a, title: "Published title", status: "published", version: 2 },
    ] as DocumentSummary[];
    expect(workspaceDocumentChoices(live, published)).toMatchObject([
      {
        id: a,
        title: "Published title",
        status: "published",
        version: 3,
        hasUnpublishedChanges: true,
      },
      { id: b, title: "Draft idea", status: "draft" },
    ]);
    expect(live[0].title).toBe("Working secret");
    expect(workspaceDocumentChoices(live, [])[0].title).toBe(
      "已发布文档（标题暂不可用）",
    );
  });
  it("reorders selected documents immutably without dropping unavailable references", () => {
    const ids = [a, b, c];
    expect(moveDocument(ids, b, -1)).toEqual([b, a, c]);
    expect(moveDocument(ids, a, -1)).toEqual(ids);
    expect(moveDocument(ids, c, 1)).toEqual(ids);
    expect(moveDocument(ids, "missing", 1)).toEqual(ids);
    expect(ids).toEqual([a, b, c]);
  });
  it("removes only explicitly selected references and their position", () => {
    const state = {
      ...emptyWorkspace(),
      documentIds: [a, b],
      positions: [
        { id: a, x: 10, y: 20 },
        { id: b, x: 30, y: 40 },
      ],
    };
    expect(removeDocument(state, a)).toMatchObject({
      documentIds: [b],
      positions: [{ id: b, x: 30, y: 40 }],
    });
    expect(state.documentIds).toEqual([a, b]);
  });
  it("validates server limits and identifiers before sending edits", () => {
    const state = {
      ...emptyWorkspace(),
      title: "A topic",
      documentIds: [a],
      questions: [{ id: "q_1", text: "Why?", done: false }],
    };
    expect(validateWorkspace(state)).toBe("");
    expect(validateWorkspace({ ...state, title: " " })).toContain("标题");
    expect(validateWorkspace({ ...state, title: "a".repeat(161) })).toContain(
      "标题",
    );
    expect(
      validateWorkspace({ ...state, description: "a".repeat(4001) }),
    ).toContain("说明");
    expect(validateWorkspace({ ...state, documentIds: [a, a] })).toContain(
      "文档",
    );
    expect(validateWorkspace({ ...state, documentIds: ["invalid"] })).toContain(
      "文档",
    );
    expect(
      validateWorkspace({
        ...state,
        questions: [{ id: "bad id", text: "Why", done: false }],
      }),
    ).toContain("问题");
    expect(
      validateWorkspace({
        ...state,
        questions: [{ id: "q", text: "", done: false }],
      }),
    ).toContain("问题");
    expect(
      validateWorkspace({ ...state, positions: [{ id: b, x: 1, y: 2 }] }),
    ).toContain("位置");
    expect(
      validateWorkspace({
        ...state,
        positions: [{ id: a, x: Infinity, y: 2 }],
      }),
    ).toContain("位置");
  });
  it("bounds finite positions and gives nonfinite coordinates a safe origin", () => {
    expect(boundedPosition(a, 100001, -100001)).toEqual({
      id: a,
      x: 100000,
      y: -100000,
    });
    expect(boundedPosition(a, NaN, Infinity)).toEqual({ id: a, x: 0, y: 0 });
  });
  describe("combining edits made in two places", () => {
    const q = (id: string, text = id, done = false) => ({ id, text, done });
    const base = { ...emptyWorkspace(), title: "周会日志", documentIds: [a, b], questions: [q("one"), q("two")], positions: [{ id: a, x: 1, y: 1 }] };
    it("keeps a question added elsewhere when only the description changed here", () => {
      const result = mergeWorkspace(base, { ...base, description: "补一句" }, { ...base, questions: [...base.questions, q("three", "如何定位首次请求")] });
      expect(result.overlaps).toEqual([]);
      expect(result.merged.description).toBe("补一句");
      expect(result.merged.questions.map((item) => item.id)).toEqual(["one", "two", "three"]);
      expect(result.incoming).toEqual(["新增了问题「如何定位首次请求」"]);
    });
    it("combines additions, removals, ticks and order from both sides", () => {
      const local = { ...base, documentIds: [b, a, c], questions: [q("one", "one", true), q("two"), q("mine")] };
      const latest = { ...base, title: "新标题", documentIds: [a], questions: [q("one", "改写"), q("theirs")], positions: [{ id: a, x: 9, y: 9 }] };
      const { merged, overlaps, incoming } = mergeWorkspace(base, local, latest, (id) => id.slice(0, 1));
      expect(overlaps).toEqual([]);
      expect(merged.title).toBe("新标题");
      expect(merged.documentIds.sort()).toEqual([a, c].sort());
      expect(merged.questions.find((item) => item.id === "one")).toEqual(q("one", "改写", true));
      expect(merged.questions.map((item) => item.id).sort()).toEqual(["mine", "one", "theirs"]);
      expect(merged.positions).toEqual([{ id: a, x: 9, y: 9 }]);
      expect(incoming.join()).toContain("移除了");
      expect(incoming.join()).toContain("删除了问题「two」");
    });
    it("lists what would be lost when both sides rewrote the same thing", () => {
      const result = mergeWorkspace(base, { ...base, title: "甲", questions: [q("one", "我的写法"), q("two")] }, { ...base, title: "乙", questions: [q("two")] });
      expect(result.overlaps).toEqual(["标题：这里写的是「甲」，另一处写的是「乙」", "问题「我的写法」：这里有修改，另一处已删除"]);
      expect(result.merged.title).toBe("甲");
      expect(result.merged.questions.map((item) => item.text)).toEqual(["我的写法", "two"]);
    });
    it("never drops a question rewritten elsewhere after it was deleted here, and follows the new order", () => {
      const result = mergeWorkspace(base, { ...base, questions: [q("two")] }, { ...base, questions: [q("two"), q("one", "补充后的问题")] });
      expect(result.merged.questions.map((item) => item.text)).toEqual(["two", "补充后的问题"]);
      expect(result.incoming.join()).toContain("修改了你删除的问题");
      expect(mergeWorkspace(base, base, base)).toEqual({ merged: base, incoming: [], overlaps: [] });
      expect(mergeWorkspace(base, base, { ...base, documentIds: [b, a] }).merged.documentIds).toEqual([b, a]);
    });
  });
  it("keeps missing references visible and differentiates drafts from published content", () => {
    const docs = [
      { id: a, title: "Draft", status: "draft" },
      { id: b, title: "Published", status: "published" },
    ] as DocumentSummary[];
    expect(
      resolveWorkspaceDocuments([c, a, b], docs).map((item) => [
        item.id,
        item.availability,
      ]),
    ).toEqual([
      [c, "unavailable"],
      [a, "draft"],
      [b, "published"],
    ]);
  });
});
