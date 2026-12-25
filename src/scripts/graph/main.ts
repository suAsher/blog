import { requestJSON } from "../../lib/documents";
import { normalizeGraphSnapshot, type GraphSnapshot } from "../../lib/graph";
import type { SearchArticle } from "../../lib/search";
import { loadIndex } from "../shared";
import { KnowledgeGraphCanvas } from "./canvas";

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

let graph: KnowledgeGraphCanvas | undefined;
let drawn = new Set<string>();
let truncated = false;
let searchVersion = 0;
/** Enough to pick from; the full-text page is the place for longer lists. */
const MORE_LIMIT = 50;

function renderList(snapshot: GraphSnapshot): void {
  const list = element("graph-node-list");
  list.replaceChildren(
    ...snapshot.nodes.map((node) => {
      const link = document.createElement("a");
      link.href = `/articles/${encodeURIComponent(node.id)}/`;
      link.dataset.nodeId = node.id;
      link.textContent = node.title;
      link.addEventListener("focus", () => graph?.setHighlighted(node.id));
      link.addEventListener("pointerenter", () => graph?.setHighlighted(node.id));
      link.addEventListener("pointerleave", () => graph?.setHighlighted(""));
      return link;
    }),
  );
}

async function loadGraph(): Promise<void> {
  const state = element("graph-state");
  const retry = element<HTMLButtonElement>("graph-retry");
  retry.hidden = true;
  state.hidden = false;
  state.textContent = "正在梳理知识之间的连接…";
  try {
    const raw = await requestJSON<GraphSnapshot>("/api/graph?view=published&limit=300");
    const snapshot = normalizeGraphSnapshot(raw);
    drawn = new Set(snapshot.nodes.map((node) => node.id));
    truncated = snapshot.totalNodes > snapshot.nodes.length;
    element("graph-node-count").textContent = String(snapshot.totalNodes);
    element("graph-edge-count").textContent = String(snapshot.totalEdges);
    element("graph-truncated").hidden = !snapshot.truncated;
    element("graph-stage").dataset.layoutMode = matchMedia("(prefers-reduced-motion: reduce)").matches ? "static" : "force";
    if (!snapshot.nodes.length) {
      state.textContent = "还没有已发布的知识节点。发布第一篇文章后，它会从这里亮起。";
      element("graph-stage").classList.add("is-empty");
      renderList(snapshot);
      return;
    }
    element("graph-stage").dataset.loadState = "ready";
    state.hidden = true;
    renderList(snapshot);
    graph = new KnowledgeGraphCanvas(
      element<HTMLCanvasElement>("knowledge-graph-canvas"),
      element("graph-stage"),
      snapshot,
    );
  } catch {
    element("graph-stage").dataset.loadState = "error";
    state.textContent = "知识星图暂时无法读取。文章仍可照常浏览，稍后可以再试一次。";
    retry.hidden = false;
  }
}

const words = (query: string) => query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
const matches = (title: string, terms: string[]) => {
  const text = title.toLocaleLowerCase();
  return terms.every((term) => text.includes(term));
};
/** The drawing stops at a node budget, but every published title stays findable. */
async function search(query: string): Promise<void> {
  const version = ++searchVersion;
  const terms = words(query);
  const list = element("graph-node-list");
  const status = element("graph-search-status");
  const more = element("graph-more-list");
  let first = "";
  let found = 0;
  list.querySelectorAll<HTMLAnchorElement>("a").forEach((link) => {
    const visible = matches(link.textContent || "", terms);
    link.hidden = !visible;
    if (!visible) return;
    found++;
    if (!first) first = link.dataset.nodeId || "";
  });
  graph?.setHighlighted(terms.length ? first : "");
  more.replaceChildren();
  status.replaceChildren();
  if (!terms.length) return;
  let rest: SearchArticle[] = [];
  let failed = false;
  if (truncated) {
    try {
      const index = await loadIndex();
      if (version !== searchVersion) return;
      rest = index.filter((article) => !drawn.has(article.id) && matches(article.title, terms));
    } catch {
      if (version !== searchVersion) return;
      failed = true;
    }
  }
  more.replaceChildren(
    ...rest.slice(0, MORE_LIMIT).map((article) => {
      const link = document.createElement("a");
      link.href = `/articles/${encodeURIComponent(article.id)}/`;
      link.textContent = article.title;
      return link;
    }),
  );
  const parts = [
    found || rest.length ? `图中 ${found} 篇` : "没有标题包含这些词的文章。",
    rest.length ? `另有 ${rest.length} 篇未画进图里，列在下方` : "",
    failed ? "未画进图里的文章暂时查不到" : "",
  ].filter(Boolean);
  const full = document.createElement("a");
  full.className = "quiet-link mint";
  full.href = `/articles/?q=${encodeURIComponent(query)}`;
  full.textContent = "搜索正文 →";
  status.append(parts.join("，").replace("。，", "。"), " ", full);
}
element<HTMLInputElement>("graph-search").addEventListener("input", (event) =>
  void search((event.target as HTMLInputElement).value.trim()),
);
element("graph-zoom-in").addEventListener("click", () => graph?.zoomBy(1.2));
element("graph-zoom-out").addEventListener("click", () => graph?.zoomBy(1 / 1.2));
element("graph-reset").addEventListener("click", () => graph?.resetView());
element("graph-retry").addEventListener("click", () => void loadGraph());
void loadGraph();
