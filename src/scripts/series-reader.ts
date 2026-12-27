import { requestJSON, type DocumentDetail, type DocumentList } from "../lib/documents";
import { seriesHref, seriesNeighbors } from "../lib/series";
import { element } from "./shared";

/** Some articles close with a hand-picked previous/next line. Its order may
 * differ from the titles, and two answers to "what is next" are worse than one. */
function hasOwnNavigation(): boolean {
  const blocks = [...document.querySelectorAll("#article-body > *")].slice(-3);
  return blocks.some((block) =>
    [...block.querySelectorAll<HTMLAnchorElement>('a[href^="/articles/"]')].some(
      (link) => /^(?:上一篇|下一篇)/.test(link.textContent?.trim() || ""),
    ),
  );
}

/** An explicit learning route has its own order and takes precedence. */
export async function initSeriesNavigation(data: DocumentDetail): Promise<void> {
  const target = document.getElementById("learning-navigation");
  const series = data.series?.trim();
  if (!target || !series || new URLSearchParams(location.search).has("path")) return;
  if (hasOwnNavigation()) return;
  try {
    const list = await requestJSON<DocumentList>(
      `/api/documents?status=published&limit=1000&sort=chapter&series=${encodeURIComponent(series)}`,
    );
    const neighbors = seriesNeighbors(list.documents, data.id);
    if (!neighbors) return;
    const links = element("div", "learning-reader-links series-links");
    for (const [label, item] of [
      ["上一篇", neighbors.previous],
      ["下一篇", neighbors.next],
    ] as const) {
      if (!item) continue;
      const link = element("a", "button");
      link.href = `/articles/${encodeURIComponent(item.id)}/`;
      link.append(element("small", "", label), element("span", "", item.title));
      links.append(link);
    }
    const all = element("a", "quiet-link mint", "查看整个系列 →");
    all.href = seriesHref(series);
    target.setAttribute("aria-label", "系列文章导航");
    target.replaceChildren(
      element("span", "eyebrow", "所属系列"),
      element("h2", "", series),
      element("p", "", `第 ${neighbors.index} / ${neighbors.total} 篇`),
      links,
      all,
    );
    target.hidden = false;
  } catch {
    // Optional navigation. The article and its other links stay available.
  }
}
