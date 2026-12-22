import { describe, expect, it } from "vitest";
import { seriesHref, seriesNeighbors } from "../../src/lib/series";

const docs = ["实测 10｜尾声", "实测 02｜盘点", "实测 01｜验收"].map((title, i) => ({ id: String(i), title }));

describe("series reading order", () => {
  it("follows numbers in titles rather than text order", () => {
    expect(seriesNeighbors(docs, "1")).toMatchObject({ index: 2, total: 3, previous: { id: "2" }, next: { id: "0" } });
    expect(seriesNeighbors(docs, "0")).toMatchObject({ index: 3, next: null });
  });
  it("offers nothing for a single or unknown article", () => {
    expect(seriesNeighbors(docs.slice(0, 1), "0")).toBeNull();
    expect(seriesNeighbors(docs, "missing")).toBeNull();
  });
  it("encodes the series in the list address", () => {
    expect(seriesHref("GPU & RDMA")).toBe("/articles/?series=GPU%20%26%20RDMA");
  });
});
