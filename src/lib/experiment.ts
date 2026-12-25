import { parseChart, type ChartSpec } from "./content-blocks";
import type { DocumentContent } from "./documents";

// Each column is a run, each row a metric in one unit. Never combine different
// units on the same axis or assume the sign of a change means improvement.
export interface Metric {
  name: string;
  unit: string;
  values: number[];
}

/** "1,200,1,440" may be four values or two; the writer decides, never the parser. */
export class AmbiguousMeasurements extends Error {
  constructor(
    readonly line: number,
    readonly separate: string[],
    readonly grouped: string[],
  ) {
    super("第 " + (line + 1) + " 行的逗号可能是千位分隔符，请先确认怎样读取。");
  }
}
const thousands = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const spread = (cells: string[]) => {
  const values = cells.map(Number).filter((n) => n > 0);
  // One value beside zeros has nothing to be close to; only a wild rival loses to it.
  if (values.length < 2 && values.length < cells.length) return 100;
  return Math.max(...values) / Math.min(...values);
};
/** Repeated runs measure the same thing, so the reading whose values lie closer
    together is the likelier one. `glued` marks cells that follow a plain comma
    with no space around it, the only kind that can sit inside a number. */
function groupedReading(cells: string[], glued: boolean[]): string[] | undefined {
  if (cells.length > 14 || !cells.every((cell) => /^\d+(?:\.\d+)?$/.test(cell))) return;
  let best = cells;
  const walk = (at: number, taken: string[]) => {
    if (at === cells.length) {
      if (taken.length > 1 && spread(taken) < spread(best)) best = taken;
      return;
    }
    let value = cells[at];
    walk(at + 1, [...taken, value]);
    if (!/^[1-9]\d{0,2}$/.test(value)) return;
    for (let next = at + 1; next < cells.length && glued[next] && /^\d{3}(?:\.\d+)?$/.test(cells[next]); next++) {
      value += cells[next];
      walk(next + 1, [...taken, value]);
      if (cells[next].includes(".")) return;
    }
  };
  walk(0, []);
  return best === cells ? undefined : best;
}
/** Rewrite one row the way the writer confirmed, so it reads the same from then on. */
export function confirmMeasurements(input: string, choice: AmbiguousMeasurements, cells: string[]) {
  let row = -1;
  return input
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim() || ++row !== choice.line) return line;
      const [name, unit] = line.split(/[,，]/).map((cell) => cell.trim());
      return [name, unit, ...cells].join(", ");
    })
    .join("\n");
}

export function readMeasurements(input: string): Metric[] {
  if (input.length > 16000) throw new Error("表格过长，最多 16,000 个字符。");
  const lines = input.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length || lines.length > 12)
    throw new Error("请填写 1 到 12 行测量数据。");
  let columns = 0;
  const names = new Set<string>();
  return lines.map((line, i) => {
    const tabs = line.includes("\t");
    // Separators stay in the list, so each one can be checked for spaces.
    const parts = tabs ? line.split(/(\t)/) : line.split(/([,，])/);
    const raw = parts.filter((_, index) => index % 2 === 0);
    const [name, unit, ...cells] = raw
      .map((cell) => cell.trim())
      // Tabs already separate the cells, so a comma inside one can only group digits.
      .map((cell) => (tabs && thousands.test(cell) ? cell.replaceAll(",", "") : cell));
    const row = "第 " + (i + 1) + " 行";
    if (!tabs) {
      const glued = cells.map((_, index) => /\S,\S/.test(parts.slice(2 * index + 2, 2 * index + 5).join("")));
      const grouped = groupedReading(cells, glued);
      if (grouped) throw new AmbiguousMeasurements(i, cells, grouped);
    }
    if (
      !name ||
      name.length > 48 ||
      !unit ||
      unit.length > 20 ||
      cells.length < 2 ||
      cells.length > 10
    )
      throw new Error(row + "需要指标、单位、基线和 1 到 9 次复测。");
    if (columns && cells.length !== columns)
      throw new Error(row + "的测量次数与首行不一致。");
    columns = cells.length;
    const key = JSON.stringify([name, unit]);
    if (names.has(key))
      throw new Error(row + "指标与单位重复，请注明不同的测试条件。");
    names.add(key);
    const values = cells.map((cell, run) => {
      if (!cell) throw new Error(row + "「" + name + "」缺少数值：" + runName(run) + "。");
      const n = Number(cell);
      if (
        !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cell) ||
        !Number.isFinite(n) ||
        n > 1e12 ||
        (n > 0 && n < 1e-12) ||
        (!n && /[1-9]/.test(cell.split(/e/i)[0]))
      )
        throw new Error(
          row +
            "「" + name + "」（" + runName(run) + "）应为 0 或 10⁻¹² 到 10¹² 之间的数字，单位请写在第二列。",
        );
      return n;
    });
    return { name, unit, values };
  });
}

export function delta(base: number, value: number) {
  if (base === 0) return "基线为 0";
  const pct = ((value - base) / base) * 100;
  if (pct === 0) return "0%";
  return (
    (pct > 0 ? "+" : "−") +
    (Math.abs(pct) < 0.01 ? "<0.01" : Math.abs(pct).toFixed(2)) +
    "%"
  );
}

export const runName = (i: number) => (i ? "复测 " + i : "基线");
export const escapeMeasurement = (value: string) =>
  value.replace(/[\\`*_{}[\]()<>|!~&]/gu, "\\$&");

export function chartFor(metric: Metric): ChartSpec {
  return parseChart(
    JSON.stringify({
      type: "bar",
      title: metric.name + " · " + metric.unit,
      labels: metric.values.map((_, i) => runName(i)),
      series: [{ name: metric.name, values: metric.values }],
    }),
  );
}

export const contextPlaceholder =
  "待填写硬件、软件版本、测试参数和每轮改变的变量。";
export function experimentDraft(
  title: string,
  input: string,
  date: string,
  context: string,
): DocumentContent {
  if (!title.trim() || title.length > 120)
    throw new Error("请输入实验名称，最多 120 字。");
  const metrics = readMeasurements(input);
  const headers = [
    "指标",
    "单位",
    ...metrics[0].values.map((_, i) => runName(i)),
    "末次相对基线",
  ];
  const table = [
    headers,
    headers.map(() => "---"),
    ...metrics.map(({ name, unit, values }) => [
      escapeMeasurement(name),
      escapeMeasurement(unit),
      ...values.map(String),
      delta(values[0], values[values.length - 1]),
    ]),
  ]
    .map((row) => "| " + row.join(" | ") + " |")
    .join("\n");
  const charts = metrics
    .map(
      (metric) =>
        "```chart\n" +
        JSON.stringify(chartFor(metric)).replaceAll("`", "\\u0060") +
        "\n```",
    )
    .join("\n\n");
  const source = [
    "## 环境与变量",
    context.trim()
      ? context
          .trim()
          .split(/\r?\n/)
          .map((line) => "> " + escapeMeasurement(line))
          .join("\n")
      : contextPlaceholder,
    "## 复测对比",
    table,
    "变化率按（末次 − 基线）÷ 基线计算。基线为零时不计算百分比。请结合指标含义判断改善或退化。",
    charts,
    "## 原始证据与操作步骤",
    "待补充命令、原始记录位置与异常。请先移除凭据。",
    "## 结论与下一步",
    "待复核测试条件和可重复性，记录影响范围与下一次验证计划。",
  ].join("\n\n");
  return {
    title: title.trim(),
    kind: "article",
    date,
    category: "实验记录",
    tags: ["复测"],
    cover: "",
    description:
      `${metrics[0].name} ${metrics[0].values[0]} → ${metrics[0].values.at(-1)} ${metrics[0].unit} · ` +
      metrics.length +
      " 项指标 · " +
      (metrics[0].values.length - 1) +
      " 轮复测",
    source,
  };
}
