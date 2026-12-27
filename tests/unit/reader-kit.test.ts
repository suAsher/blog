import { describe, expect, it } from "vitest";
import { columnKinds, measure, namesRows } from "../../src/reader-kit/table";
import { diagramName } from "../../src/reader-kit/diagram-engine";

describe("tables in the reader", () => {
  it("keeps figures and short words whole and lets explanations wrap", () => {
    expect(columnKinds([
      ["卡数", "AllToAll", "说明"],
      ["64", "566.58 / 566.72", "允许 NVLS 时的平均值，单位 GB/s"],
      ["72", "440.77 / 436.52", "关闭后略低"],
    ])).toEqual(["tight", "tight", "text"]);
    expect(columnKinds([["进入服务端的请求总数"], ["是"], ["否"]])).toEqual(["head"]);
    expect(columnKinds([])).toEqual([]);
  });
  it("treats the first column as row names only when it can tell rows apart", () => {
    expect(namesRows(["48", "64", "72"])).toBe(true);
    expect(namesRows(["1", "1", "2"])).toBe(false);
    expect(namesRows(["甲", "", "乙"])).toBe(false);
    expect(namesRows(["一整句很长很长的说明文字放在第一列里", "短"])).toBe(false);
  });
  it("measures Chinese and Latin text on one scale", () => {
    expect(measure("卡数")).toBe(2);
    expect(measure("ab")).toBeCloseTo(1.1);
  });
});

it("names each kind of diagram", () => {
  expect(diagramName("sequenceDiagram\n A->>B: x")).toBe("时序图");
  expect(diagramName("  flowchart TD\n A-->B")).toBe("流程图");
  expect(diagramName("unknown")).toBe("图解");
});
