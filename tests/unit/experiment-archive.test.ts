import { describe, it, expect } from "vitest";
import { experimentDraft } from "../../src/lib/experiment";
import {
  readRecord,
  compareRecords,
  analysisCSV,
  analysisDraft,
} from "../../src/lib/experiment-archive";

const date = "2026-12-13";
const documentOf = (input: string, title = "A") => ({
  ...experimentDraft(title, input, date, "软件 v1.0\n网络 a_b* & <>"),
  id: title === "A" ? "a".repeat(32) : "b".repeat(32),
  version: 2,
  status: "draft" as const,
});
const doc = documentOf("吞吐量,GB/s,1000,10,12,20\n延迟,ms,50,40,20,0");
const a = readRecord(doc);
const b = readRecord(
  documentOf("吞吐量,GB/s,0,60,40\n延迟,ms,0,3,5\n吞吐量,Gb/s,0,20,22", "B"),
);
describe("experiment archive", () => {
  it("retains handwritten environment notes without copying the empty prompt", () => {
    const plain = experimentDraft("A", "吞吐量,GB/s,1,2", date, "");
    expect(readRecord({ ...doc, ...plain }).context).toBe("");
    const edited = doc.source.replace(
      "## 复测对比",
      "追加的条件。\n\n## 复测对比",
    );
    expect(readRecord({ ...doc, source: edited }).context).toBe(
      a.context + "\n\n追加的条件。",
    );
    expect(() =>
      readRecord({ ...doc, source: doc.source + "\n\n## 复测对比" }),
    ).toThrow();
  });
  it("suppresses averaging noise without hiding real changes at small scales", () => {
    const first = readRecord(documentOf("时间,s,0,0.1\n质量,g,0,1e-12"));
    const next = readRecord(
      documentOf("时间,s,0,0.1,0.1,0.1\n质量,g,0,2e-12,2e-12,2e-12", "B"),
    );
    const comparisons = compareRecords([first, next], first.id, "mean");
    expect(comparisons.map((row) => row.points[1]?.change)).toEqual([
      "0%",
      "+100.00%",
    ]);
  });
  it("reads escaped names and ignores examples inside code fences", () => {
    const d = documentOf("a|b_\\z\tMB/s\t0\t1e-10");
    const record = readRecord({
      ...d,
      source: "~~~md\n## 复测对比\n~~~\n" + d.source.replaceAll("\n", "\r\n"),
    });
    expect(record.context).toBe("软件 v1.0\n网络 a_b* & <>");
    expect(record.metrics).toEqual([
      { name: "a|b_\\z", unit: "MB/s", values: [0, 1e-10] },
    ]);
    expect(
      readRecord({ ...doc, source: doc.source.replace(/> .+/g, "") }).context,
    ).toBe("");
  });
  it("uses only an unambiguous valid measurement table and checks chart agreement", () => {
    for (const source of [
      "",
      "x".repeat(250001),
      doc.source.replace("复测 2", "run 2"),
      doc.source.replace("| 12 |", "| 16 |"),
      doc.source.replace("| 12 |", "| x |"),
      doc.source.replace("1000 |", "1000 | 1 |"),
      doc.source.replace("| 指标 |", "指标 |"),
    ]) {
      expect(() => readRecord({ ...doc, source })).toThrow();
    }
    expect(() => readRecord({ ...doc, status: "trash" })).toThrow();
    expect(() => readRecord({ ...doc, category: "笔记" })).toThrow();
    expect(
      readRecord({ ...doc, source: doc.source.split("变化率按")[0] }).metrics,
    ).toEqual(a.metrics);
  });
  it("compares each name and unit separately, preserving zero and missing points", () => {
    const [bw, lat, bits] = compareRecords([a, b], a.id, "last");
    expect(bw.points.map((p) => p?.change)).toEqual(["参照", "+100.00%"]);
    expect(lat.points[1]?.change).toBe("参照为 0");
    expect(bits.points).toEqual([
      null,
      { value: 22, change: "参照缺项", samples: 2 },
    ]);
    expect(compareRecords([a, b], b.id, "last")[0].points[0]?.change).toBe(
      "−50.00%",
    );
    expect(() => compareRecords([a], "other", "last")).toThrow();
  });
  it("does not include the original baseline in the mean or median", () => {
    expect(compareRecords([a, b], b.id, "mean")[0].points[0]?.value).toBe(14);
    expect(
      compareRecords([a, b], b.id, "median")[0].points.map((p) => p?.value),
    ).toEqual([12, 50]);
  });
  it("protects exported CSV and retains the run count, version and reference", () => {
    const csv = analysisCSV([{ ...a, title: '  =X("a")' }, b], b.id, "median");
    expect(csv).toContain('"\'  =X(""a"")"');
    expect(csv).toContain('2,"吞吐量","GB/s",3,"中位数",12,"' + b.id + '"');
    expect(csv).toContain('"缺项"');
    expect(csv).not.toContain("软件 v1.0");
  });
  it("writes a separate private analysis linked to the records", () => {
    const draft = analysisDraft([a, b], a.id, "last", date);
    expect(draft.related).toEqual([a.id, b.id]);
    expect(draft.source).toContain("A（参照）");
    expect(draft.source).toContain("40（+100.00%）");
    expect(draft.source).not.toContain("网络");
    expect(draft.visibility).toBeUndefined();
    expect(() => analysisDraft([a], a.id, "mean", date)).toThrow();
  });
});
