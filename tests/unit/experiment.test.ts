import { describe, expect, it } from "vitest";
import { parseChart } from "../../src/lib/content-blocks";
import {
  AmbiguousMeasurements,
  confirmMeasurements,
  readMeasurements,
  delta,
  experimentDraft,
} from "../../src/lib/experiment";

describe("experiment comparison", () => {
  it("accepts pasted tables and preserves zero without making up a relative change", () => {
    const rows = readMeasurements(
      "吞吐量\tGB/s\t0\t2\t3\n延迟，ms，1e2，83，75",
    );
    expect(rows[1].values).toEqual([100, 83, 75]);
    expect(delta(0, 3)).toBe("基线为 0");
    expect(delta(100, 75)).toBe("−25.00%");
    expect(delta(120, 144)).toBe("+20.00%");
    expect(delta(120, 120)).toBe("0%");
  });
  it.each([
    "",
    "x,ms,1",
    "x,m,,4",
    "a,b,1,-1",
    "a,b,0x2,2",
    "a,b,Infinity,1",
    "x,b,1,1\nx,b,2,2",
    "x,b,1,1\na,s,1,2,3",
    "x,ms,1e-999,2",
    "x,b,1e13,1",
  ])("rejects incomplete or ambiguous input %s", (input) => {
    expect(() => readMeasurements(input)).toThrow();
  });
  const ambiguity = (input: string) => {
    try {
      readMeasurements(input);
    } catch (error) {
      if (error instanceof AmbiguousMeasurements) return error;
      throw error;
    }
  };
  it.each([
    ["吞吐量,tok/s,1,200,1,440", ["1200", "1440"]],
    ["吞吐量, tok/s, 1,200, 1,440", ["1200", "1440"]],
    ["吞吐量，tok/s，1,200，1,440.5", ["1200", "1440.5"]],
    ["吞吐量,tok/s,1,200,980", ["1200", "980"]],
    ["吞吐量,tok/s,980,1,200,1,250", ["980", "1200", "1250"]],
    ["错误,次,0,1,200", ["0", "1200"]],
    ["吞吐量,tok/s,1,200,300,1,440,500", ["1200300", "1440500"]],
  ])("asks before reading possible thousands separators in %s", (input, grouped) => {
    const problem = ambiguity(input)!;
    expect(problem.grouped).toEqual(grouped);
    // Either answer is written back in a form that is never asked about again.
    for (const cells of [problem.grouped, problem.separate])
      expect(readMeasurements(confirmMeasurements(input, problem, cells))[0].values).toEqual(cells.map(Number));
  });
  it.each([
    "吞吐量, tok/s, 120, 126, 144",
    "吞吐量,tok/s,120,126,144",
    "首字延迟,ms,250,240,200",
    "吞吐量, tok/s, 1, 200, 1, 440",
    "误差,次,0,500,600",
  ])("reads ordinary runs without asking: %s", (input) => {
    expect(ambiguity(input)).toBeUndefined();
  });
  it("names the empty cell instead of asking to check the range", () => {
    expect(() => readMeasurements("首字延迟\tms\t200\t\t160")).toThrow("第 1 行「首字延迟」缺少数值：复测 1");
    expect(() => readMeasurements("首字延迟,ms,,160")).toThrow("缺少数值：基线");
    expect(() => readMeasurements("首字延迟,ms,200,1e13")).toThrow("（复测 1）应为 0 或");
  });
  it("points at the row to confirm and leaves the others alone", () => {
    const input = "延迟,ms,250,200\n\n吞吐量,tok/s,1,200,1,440";
    const problem = ambiguity(input)!;
    expect(problem.message).toContain("第 2 行");
    expect(confirmMeasurements(input, problem, problem.grouped)).toBe("延迟,ms,250,200\n\n吞吐量, tok/s, 1200, 1440");
  });
  it("reads grouped digits pasted from a spreadsheet, where tabs separate the cells", () => {
    expect(readMeasurements("吞吐量\ttok/s\t1,200\t1,440")[0].values).toEqual([1200, 1440]);
    expect(() => readMeasurements("吞吐量\ttok/s\t1,20\t1,440")).toThrow();
  });
  it("writes a Markdown table and one compatible chart per unit with no public visibility", () => {
    const doc = experimentDraft(
      "test",
      "请求|次,ops,100,150\n排队,ms,10,5",
      "2026-12-12",
      "[[demo]]",
    );
    expect(doc.visibility).toBeUndefined();
    expect(doc.source).not.toContain("[[demo]]");
    expect(doc.source).toContain("+50.00%");
    expect(doc.source).toContain("−50.00%");
    const charts = [...doc.source.matchAll(/```chart\n([^\n]+)\n```/g)].map(
      (match) => parseChart(match[1]),
    );
    expect(charts).toHaveLength(2);
    expect(charts[1].series[0].values).toEqual([10, 5]);
  });
});
