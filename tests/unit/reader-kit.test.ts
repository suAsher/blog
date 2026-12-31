import { describe, expect, it } from "vitest";
import { columnKinds, measure, namesRows, rowNames } from "../../src/reader-kit/table";
import { foldText, placesIn } from "../../src/reader-kit/look";
import { linkOf, markOf, nameOf, readLink, textOf } from "../../src/reader-kit/lines";
import { differ, forSheet, sheetOf } from "../../src/reader-kit/rows";
import { pieces } from "../../src/reader-kit/headline";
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
  it("takes the second column along where only both together name a row", () => {
    expect(rowNames([["1", "占用中"], ["1", "释放后"], ["2", "占用中"]])).toBe(2);
    expect(rowNames([["48", "x"], ["72", "x"]])).toBe(1);
    expect(rowNames([["1", "x"], ["1", "x"]])).toBe(0);
    expect(rowNames([["1", ""], ["1", "x"]])).toBe(0);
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

describe("title lines", () => {
  it("keeps short Chinese words whole that the browser takes apart", () => {
    const titles: [string, string[]][] = [
      ["72 卡 AllToAll 回落 22%，先查映射、分块还是托盘", ["回落", "映射", "托盘"]],
      ["GET 写入数据库之前，排查尾延迟和前缀缓存", ["写入", "数据库", "排查", "尾延迟", "前缀"]],
      ["会话标识、端口与首字节，哪一步慢了？", ["会话", "端口", "首字节", "哪一步", "慢了？"]],
      ["时限从 2 秒收紧到 1.2 秒，64 张卡的分布式训练、后训练", ["2 秒", "1.2 秒", "64 张卡", "后训练"]],
    ];
    for (const [title, words] of titles) {
      const parts = pieces(title);
      expect(parts.join("")).toBe(title);
      for (const word of words) expect(parts.some((part) => part.includes(word)), `${word} in ${parts.join("|")}`).toBe(true);
    }
  });
  it("still leaves places to break and never starts a line with punctuation", () => {
    const parts = pieces("重试之前，先决定哪些结果可以再试？");
    expect(parts.length).toBeGreaterThan(4);
    expect(parts.every((part) => !/^[，。？、！]/.test(part))).toBe(true);
  });
});

describe("finding words in an article", () => {
  const cut = (raw: string, words: string) => placesIn(raw, words).map(([from, to]) => raw.slice(from, to));
  it("makes no difference of case, width and runs of space, and gives the text as written", () => {
    expect(cut("首字 P95 与 ｐ９５，再看 p95", "P95")).toEqual(["P95", "ｐ９５", "p95"]);
    expect(cut("KV\n   Cache 和 kv cache", "kv cache")).toEqual(["KV\n   Cache", "kv cache"]);
    expect(cut("好🙂的🙂", "🙂")).toEqual(["🙂", "🙂"]);
    expect(cut("aaaa", "aa")).toEqual(["aa", "aa"]);
    expect(cut("a.b(c)", ".b(")).toEqual([".b("]);
    expect(placesIn("abc", "  ")).toEqual([]);
  });
  it("leads every folded letter back into the text", () => {
    const { folded, map } = foldText("①　Ａ\t b");
    expect(folded).toBe("1 a b");
    expect(map).toHaveLength(folded.length + 1);
  });
});

describe("lines of code", () => {
  const source = "a\n\tb \n\n中文\n";
  it("copies exactly the lines, without the end of the last one", () => {
    expect(textOf(source, { from: 2, to: 4 })).toBe("\tb \n\n中文");
    expect(nameOf({ from: 3, to: 3 })).toBe("第 3 行");
  });
  it("names them in a link that can be read again, and nothing else", () => {
    const link = { block: 3, from: 36, to: 40, mark: markOf(source) };
    expect(readLink(linkOf(link))).toEqual(link);
    expect(readLink(linkOf({ ...link, to: 36 }))).toEqual({ ...link, to: 36 });
    for (const wrong of ["", "#heading-3", "#code-0.L1.abcdefg", "#code-1.L0.abcdefg", "#code-1.L5-2.abcdefg", "#code-1.L1.abc", "#code-1.L1.ABCDEFG", "#code-1.L1.abcdefg&x=1"]) expect(readLink(wrong), wrong).toBeUndefined();
  });
  it("knows a changed block, whatever ends its lines", () => {
    expect(markOf("a\r\nb\r\n")).toBe(markOf("a\nb"));
    expect(markOf("a\nb")).not.toBe(markOf("a\nb "));
    expect(markOf("")).toMatch(/^[0-9a-z]{7}$/);
  });
});

describe("rows for a spreadsheet", () => {
  it("keeps figures as written and lets nothing become a formula", () => {
    for (const plain of ["-5.1%", "+3", "-5.1 GB/s", "300 ms", "666.2 → 705.7", "—"]) expect(forSheet(plain)).toEqual({ text: plain, guarded: false });
    for (const risky of ["=1+1", "@SUM(A1)", "+cmd|' /C calc'!A0", "-2+3"]) expect(forSheet(risky)).toEqual({ text: `'${risky}`, guarded: true });
    expect(forSheet('说 "是"')).toEqual({ text: '"说 ""是"""', guarded: false });
    expect(sheetOf([["上限", "耗时"], ["1", "=300"]])).toEqual({ text: "上限\t耗时\n1\t'=300", guarded: 1 });
  });
  it("says in which columns two rows differ", () => {
    expect(differ(["1", "占用中", "300 ms"], ["1", "释放后", "0 ms"])).toEqual([1, 2]);
  });
});
