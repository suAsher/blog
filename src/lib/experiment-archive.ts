import { Lexer, type Token } from "marked";
import { parseChart } from "./content-blocks";
import {
  contextPlaceholder,
  delta,
  escapeMeasurement,
  readMeasurements,
  runName,
  type Metric,
} from "./experiment";
import type { DocumentContent, DocumentDetail } from "./documents";

export interface ExperimentRecord {
  id: string;
  title: string;
  version: number;
  date: string;
  context: string;
  metrics: Metric[];
}

export const methods = {
  last: "末次",
  mean: "平均值",
  median: "中位数",
} as const;
export type Method = keyof typeof methods;
export const maximumRecords = 6;

function section(tokens: Token[], title: string) {
  const start = tokens.findIndex(
    (t) => t.type === "heading" && t.depth === 2 && t.text === title,
  );
  if (start < 0) return [];
  const rest = tokens.slice(start + 1);
  const end = rest.findIndex((t) => t.type === "heading" && t.depth <= 2);
  return rest
    .slice(0, end < 0 ? rest.length : end)
    .filter((t) => t.type !== "space");
}

// Read the original rows so an escaped pipe or backslash survives a round trip.
// Neither computed percentages nor rendered HTML are used as observations.
const unescapeText = (value: string) =>
  value.replace(/\\([\\\x60*_{}[\]()<>|!~&])/gu, "$1");
function cells(line: string) {
  const row = line.trim();
  if (!row.startsWith("|") || !row.endsWith("|") || row.includes("\t"))
    throw new Error("请保留原复测表格的列格式。");
  const parts = [""];
  for (let i = 1; i < row.length - 1; i++) {
    if (row[i] === "|") parts.push("");
    else if (row[i] === "\\" && i + 1 < row.length - 1)
      parts[parts.length - 1] += row[i] + row[++i];
    else parts[parts.length - 1] += row[i];
  }
  return parts.map((p) => unescapeText(p.trim()));
}

export function readRecord(
  doc: Pick<
    DocumentDetail,
    "id" | "title" | "date" | "version" | "source" | "status" | "category"
  >,
): ExperimentRecord {
  const { id, title, version, date, source } = doc;
  if (doc.status === "trash" || doc.category !== "实验记录")
    throw new Error("记录已移出实验档案，请刷新列表。");
  if (source.length > 250000)
    throw new Error("记录过长，请拆分原始日志后再对比。");
  const tokens = Lexer.lex(source);
  if (
    tokens.filter(
      (t) => t.type === "heading" && t.depth === 2 && t.text === "复测对比",
    ).length > 1
  )
    throw new Error("这份文档包含多段复测对比，请拆分后重试。");
  const run = section(tokens, "复测对比");
  const table = run.filter((t) => t.type === "table");
  if (table.length !== 1)
    throw new Error("请在「复测对比」下保留一张实验室生成的测量表。");
  const [header, , ...rows] = table[0].raw.trim().split("\n").map(cells);
  if (
    header.length < 5 ||
    header.length > 13 ||
    header[0] !== "指标" ||
    header[1] !== "单位" ||
    header.at(-1) !== "末次相对基线" ||
    header.slice(2, -1).some((label, i) => label !== runName(i)) ||
    rows.some((row) => row.length !== header.length)
  )
    throw new Error("复测表头或测量列数有误。");
  const metrics = readMeasurements(
    rows.map((row) => row.slice(0, -1).join("\t")).join("\n"),
  );
  const charts = run.filter((t) => t.type === "code" && t.lang === "chart");
  if (charts.length) {
    const names = new Set<string>();
    for (const block of charts) {
      if (block.type !== "code") continue;
      const chart = parseChart(block.text);
      const metric = metrics.find(
        (m) =>
          m.name + " · " + m.unit === chart.title &&
          chart.series[0].name === m.name,
      );
      if (
        !metric ||
        names.has(chart.title) ||
        chart.series.length !== 1 ||
        chart.labels.some((l, i) => l !== runName(i)) ||
        JSON.stringify(chart.series[0].values) !== JSON.stringify(metric.values)
      )
        throw new Error("测量表与图表不一致，请先核对原记录。");
      names.add(chart.title);
    }
  }
  const context = section(tokens, "环境与变量")
    .map((t) =>
      t.type === "blockquote"
        ? unescapeText(t.raw.trim().replace(/^> ?/gm, ""))
        : t.raw.trim(),
    )
    .filter((text) => text !== contextPlaceholder)
    .join("\n\n");
  return { id, title, version, date, metrics, context };
}

function metricValue(values: number[], method: Method) {
  const runs = values.slice(1);
  if (method === "last") return runs[runs.length - 1];
  if (method === "mean")
    return runs.reduce((sum, v) => sum + v, 0) / runs.length;
  runs.sort((a, b) => a - b);
  const i = Math.floor(runs.length / 2);
  return runs.length % 2 ? runs[i] : (runs[i - 1] + runs[i]) / 2;
}

export const displayValue = (v: number) => String(Number(v.toPrecision(12)));

export function compareRecords(
  records: ExperimentRecord[],
  reference: string,
  method: Method,
) {
  const base = records.findIndex((r) => r.id === reference);
  if (base < 0 || records.length > maximumRecords)
    throw new Error("请选择有效的参照实验。");
  const metrics = new Map<string, Pick<Metric, "name" | "unit">>();
  const keyed = records.map(
    (r) =>
      new Map(
        r.metrics.map((m) => {
          const key = JSON.stringify([m.name, m.unit]);
          metrics.set(key, { name: m.name, unit: m.unit });
          return [key, m];
        }),
      ),
  );
  return Array.from(metrics, ([key, { name, unit }]) => {
    const values = keyed.map((map) => {
      const metric = map.get(key);
      return metric && metricValue(metric.values, method);
    });
    const ref = values[base];
    const points = values.map((value, i) =>
      value === undefined
        ? null
        : {
            value,
            samples: keyed[i].get(key)!.values.length - 1,
            change:
              i === base
                ? "参照"
                : ref === undefined
                  ? "参照缺项"
                  : ref === 0
                    ? "参照为 0"
                    : Math.abs(value - ref) <=
                        Number.EPSILON * 8 * Math.max(ref, value)
                      ? "0%"
                      : delta(ref, value),
          },
    );
    return { name, unit, points };
  });
}

function csvCell(value: number | string) {
  if (typeof value === "number") return String(value);
  // Guard against formulas interpreted by common spreadsheet applications.
  const safe = /^\s*[=+\-@\t\r\n＝＋－＠]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function analysisCSV(
  records: ExperimentRecord[],
  reference: string,
  method: Method,
) {
  const rows: (string | number)[][] = [
    [
      "实验",
      "日期",
      "文档 ID",
      "版本",
      "指标",
      "单位",
      "复测次数",
      "口径",
      "测量值",
      "参照 ID",
      "相对参照",
    ],
  ];
  for (const { name, unit, points } of compareRecords(
    records,
    reference,
    method,
  )) {
    points.forEach((p, i) => {
      const { title, date, id, version } = records[i];
      rows.push([
        title,
        date,
        id,
        version,
        name,
        unit,
        p?.samples ?? "",
        methods[method],
        p?.value ?? "",
        reference,
        p?.change ?? "缺项",
      ]);
    });
  }
  return (
    "\uFEFF" +
    rows.map((row) => row.map(csvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}

export function analysisDraft(
  records: ExperimentRecord[],
  reference: string,
  method: Method,
  date: string,
): DocumentContent {
  const results = compareRecords(records, reference, method);
  if (
    !results.some(
      (row) =>
        row.points.some((p) => p?.change === "参照") &&
        row.points.filter(Boolean).length > 1,
    )
  )
    throw new Error("请至少选择一组与参照同名同单位的指标。");
  const ids = records.map((r) => r.id);
  const labels = ids.map(
    (id, i) =>
      String.fromCharCode(65 + i) + (id === reference ? "（参照）" : ""),
  );
  const lines = records.map(
    (r, i) =>
      "- " +
      labels[i] +
      " · " +
      escapeMeasurement(r.title) +
      " · " +
      r.date +
      " · v" +
      r.version +
      " · " +
      (r.metrics[0].values.length - 1) +
      " 次复测",
  );
  const table = [
    ["指标", "单位", ...labels],
    labels.map(() => "---").concat(["---", "---"]),
    ...results.map((r) => [
      escapeMeasurement(r.name),
      escapeMeasurement(r.unit),
      ...r.points.map((p) =>
        p ? displayValue(p.value) + "（" + p.change + "）" : "—",
      ),
    ]),
  ]
    .map((row) => "| " + row.join(" | ") + " |")
    .join("\n");
  return {
    title: "实验对比 · " + date + " · " + methods[method],
    category: "实验分析",
    date,
    cover: "",
    tags: ["复测", "跨实验对比"],
    kind: "article",
    related: ids,
    description:
      records.length +
      " 份记录 · " +
      results.length +
      " 项指标 · 复测" +
      methods[method],
    source: [
      "## 参照与样本",
      lines.join("\n"),
      "## 复测" + methods[method],
      "仅统计复测值，不含各次实验的初始基线。百分比相对参照实验计算，缺项用破折号表示。",
      table,
      "## 条件差异与结论",
      "请复核环境、参数和证据，再判断差异是否可重复。发布前请检查记录名称和测量值的可见范围。",
    ].join("\n\n"),
  };
}
