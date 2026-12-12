import { describe, expect, it } from "vitest";
import { parseChart } from "../../src/lib/content-blocks";
import {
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
