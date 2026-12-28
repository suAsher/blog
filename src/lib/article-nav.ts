/** Articles written before the directory existed carry their own way around:
 * a line of links on top, one or more at the end. The page shows the same
 * links around the text, so these lines can step back. */
export interface NavLink { text: string; /** Empty for a link within the same article. */ id: string }

const WAYS = /^(?:返回|回到|研习室总入口$|全书首页$|知识地图$|全章地图$|本册(?:目录|实训)$|实验(?:目录|清单)?$|演练目录$|代码与样本$|Lab [A-Z\d]+$|第 \d+ 周$)/;

/** Steps through the book a text comes from: "上一篇 · 02-01 …" or just "02-03". */
const STEPS = /^(?:[上下]一[节篇课]|\d\d-\d\d$)/;

/** True when a line holds nothing but links that lead around: to a contents
 * page, or to a neighbour the page itself offers. `arranged` says that the page
 * keeps an order of its own, so the steps of the book no longer apply. */
export function isNavigation(text: string, links: NavLink[], neighbours: string[], arranged = false): boolean {
  if (!links.length) return false;
  let rest = text;
  for (const link of links) rest = rest.replace(link.text, '');
  return /^[\s·←→|、]*$/.test(rest) && links.every((link) => link.id !== '' && (neighbours.includes(link.id) || WAYS.test(link.text.trim()) || arranged && STEPS.test(link.text.trim())));
}

/** "返回分章目录 · 第 40 章 · 第 3 节" and its like: the cover says it already. */
export const isWayBack = (text: string, links: NavLink[]) =>
  links.length === 1 && /^(?:返回|回到)(?:分章目录|技术栈索引)[^，。]*$/.test(text.trim());

/** "基础设施 · GPU 节点 · v1.0 · 2026-12-16": for whoever keeps the text, not for its readers. */
export const isEditionNote = (text: string) =>
  /^[^\n，。]{2,60} · v\d+(?:\.\d+)*(?: · \d{4}-\d{2}-\d{2}|（\d{4}-\d{2}-\d{2}）)$/.test(text.trim());

/** "第 40 章 · 综合实战 · go run main.go" */
export const isRunLine = (text: string) => /^第 \d+ 章 · [^\n]*(?:go run|python3?) [^\n]*$/.test(text.trim());
