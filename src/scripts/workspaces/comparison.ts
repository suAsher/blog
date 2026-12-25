import {
  requestJSON,
  type DocumentDetail,
  type DocumentSummary,
} from "../../lib/documents";
import { button, element, get } from "./dom";
import { comparisonSelection } from "../../lib/workspaces";

let revision = 0;
let candidates: DocumentSummary[] = [];
/** The two panels on screen, so changing one side never rebuilds the other. */
let shown: { id: string; panel: HTMLElement; failed?: boolean }[] = [];
/** Last place read in each article, per side. */
const places = new Map<string, number>();
/** The same per topic in this browser, as a share of the article: widths differ next time. */
const STORAGE = "asher-compare-places-v1";
interface Remembered {
  sides: string[];
  places: Record<string, number>;
}
let topic = "";
let remembered: Record<string, Remembered> = {};
try {
  const value: unknown = JSON.parse(localStorage.getItem(STORAGE) || "{}");
  if (value && typeof value === "object" && !Array.isArray(value))
    remembered = value as Record<string, Remembered>;
} catch {
  /* Without storage the places last as long as this page. */
}
const recall = (): Remembered => {
  const value = Object.hasOwn(remembered, topic) ? remembered[topic] : undefined;
  return {
    sides: Array.isArray(value?.sides) ? value.sides : [],
    places: value?.places && typeof value.places === "object" ? value.places : {},
  };
};
function remember(change: Partial<Remembered>) {
  if (!topic) return;
  const { [topic]: _previous, ...others } = remembered;
  const next = { ...recall(), ...change };
  remembered = Object.fromEntries([
    ...Object.entries(others).slice(-19),
    [topic, { ...next, places: Object.fromEntries(Object.entries(next.places).slice(-20)) }],
  ]);
  try {
    localStorage.setItem(STORAGE, JSON.stringify(remembered));
  } catch {
    /* Reading goes on; only the place is not kept. */
  }
}
const selection = () => [
  get<HTMLSelectElement>("ws-compare-left"),
  get<HTMLSelectElement>("ws-compare-right"),
];
export function setComparisonDocuments(documents: DocumentSummary[], workspaceId = "") {
  candidates = documents.filter((doc) => doc.status === "published");
  const switched = workspaceId !== topic;
  if (switched) {
    topic = workspaceId;
    places.clear();
  }
  const values = comparisonSelection(
    candidates.map((doc) => doc.id),
    switched && recall().sides.length ? recall().sides : selection().map((select) => select.value),
  );
  selection().forEach((select, index) => {
    select.replaceChildren(
      ...candidates.map((doc) => {
        const option = element("option", "", doc.title);
        option.value = doc.id;
        return option;
      }),
    );
    select.value = values[index];
    select.disabled = !candidates.length;
  });
}
function showMessage(text: string) {
  shown = [];
  const target = get("ws-comparison");
  target.removeAttribute("aria-busy");
  target.replaceChildren(element("p", "ws-view-empty", text));
}
function restorePlaces() {
  shown.forEach(({ id, panel }, index) => {
    const key = `${index}:${id}`;
    const share = recall().places[key];
    panel.scrollTop = places.get(key) ??
      (Number.isFinite(share) ? share * (panel.scrollHeight - panel.clientHeight) : 0);
  });
}
function createPanel(index: number, ...content: (Node | string)[]) {
  const panel = element("article", "ws-compare-article");
  panel.append(
    element("span", "eyebrow", index ? "PERSPECTIVE / 02" : "PERSPECTIVE / 01"),
    ...content,
  );
  return panel;
}
function articlePanel(index: number, document: DocumentDetail) {
  const link = element("a", "ws-compare-title", document.title);
  link.href = `/articles/${encodeURIComponent(document.id)}/`;
  const heading = element("h3");
  heading.append(link);
  const body = element("div", "ws-compare-body");
  // This endpoint renders and sanitizes the published snapshot on the server.
  // Never substitute the working document or its source when unavailable.
  body.innerHTML = document.html;
  body.querySelectorAll("pre").forEach((block) => {
    block.tabIndex = 0;
    block.setAttribute("role", "region");
    block.setAttribute("aria-label", "代码块，可左右滚动");
  });
  body.querySelectorAll("table").forEach((table) => {
    const wrapper = element("div", "ws-compare-table");
    wrapper.tabIndex = 0;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", "文章表格，可左右滚动");
    table.before(wrapper);
    wrapper.append(table);
  });
  const panel = createPanel(
    index,
    heading,
    element("p", "ws-compare-meta", `已发布版本 · ${document.date}`),
    body,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  panel.addEventListener(
    "scroll",
    () => {
      // Hiding the view must not count as scrolling back to the top.
      if (!panel.offsetParent) return;
      const key = `${index}:${document.id}`, owner = topic;
      places.set(key, panel.scrollTop);
      const share = panel.scrollTop / Math.max(1, panel.scrollHeight - panel.clientHeight);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (owner !== topic) return;
        const { [key]: _older, ...rest } = recall().places;
        remember({ places: { ...rest, [key]: Math.round(share * 1e5) / 1e5 } });
      }, 250);
    },
    { passive: true },
  );
  return panel;
}
function failedPanel(index: number) {
  return createPanel(
    index,
    element("h3", "", "文章当前不可对照"),
    element(
      "p",
      "",
      "它可能已取消发布、被移入回收站，或暂时无法读取。阅读路径中的引用仍然保留。",
    ),
    button("重新读取正文", () => void renderComparison()),
  );
}
export async function renderComparison() {
  const current = ++revision;
  if (candidates.length < 2) {
    showMessage(
      "加入至少两篇已发布文章，就能在这里对照阅读。草稿会继续保留在阅读路径中。",
    );
    return;
  }
  const ids = selection().map((select) => select.value);
  if (ids[0] === ids[1]) {
    showMessage("请选择两篇不同的文章，看看它们如何回应同一个问题。");
    return;
  }
  const kept = ids.map((id, index) => {
    const side = shown[index];
    return side?.id === id && !side.failed ? side : undefined;
  });
  const target = get("ws-comparison");
  if (kept.every(Boolean)) {
    target.removeAttribute("aria-busy");
    restorePlaces();
    return;
  }
  if (!kept.some(Boolean)) showMessage("正在读取两篇文章的已发布版本…");
  target.setAttribute("aria-busy", "true");
  const next = await Promise.all(
    ids.map(async (id, index) => {
      const side = kept[index];
      if (side) return side;
      try {
        const document = await requestJSON<DocumentDetail>(
          `/api/documents/${encodeURIComponent(id)}?view=published`,
        );
        if (document.status === "published")
          return { id, panel: articlePanel(index, document) };
      } catch {
        /* Shown in place below; the other side stays readable. */
      }
      return { id, panel: failedPanel(index), failed: true };
    }),
  );
  if (revision !== current) return;
  target.removeAttribute("aria-busy");
  next.forEach(({ panel }, index) => {
    // Moving a panel that is already in place would reset its scroll position.
    if (target.children[index] === panel) return;
    if (shown[index]?.panel.parentElement === target) shown[index].panel.replaceWith(panel);
    else if (index) target.append(panel);
    else target.replaceChildren(panel);
  });
  shown = next;
  restorePlaces();
}
selection().forEach((select) =>
  select.addEventListener("change", () => {
    remember({ sides: selection().map((side) => side.value) });
    void renderComparison();
  }),
);
