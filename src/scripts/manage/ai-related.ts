import { aiRelated, aiStatus } from "../../lib/ai";
import type { RelatedDocumentSelector } from "./related-selector";
import { errorMessage } from "./utilities";

/**
 * "AI 推荐关联": compares the current draft text with published documents and
 * offers one-click additions to the related list. Hidden when AI is disabled.
 */
export function setupAiRelated(
  selector: RelatedDocumentSelector,
  currentId: () => string,
  draftText: () => string,
): void {
  const button = document.getElementById("ai-related-suggest") as HTMLButtonElement | null;
  const status = document.getElementById("ai-related-status");
  const list = document.getElementById("ai-related-list");
  if (!button || !status || !list) return;
  const container = button.parentElement as HTMLElement;
  container.hidden = true;
  void aiStatus()
    .then((value) => {
      container.hidden = !value.enabled;
    })
    .catch(() => {
      container.hidden = true;
    });

  let controller: AbortController | null = null;
  button.addEventListener("click", async () => {
    const text = draftText().trim();
    if (!text) {
      status.textContent = "先写一些正文，再请求推荐。";
      return;
    }
    controller?.abort();
    controller = new AbortController();
    button.disabled = true;
    status.textContent = "正在比较已发布文档…";
    list.hidden = true;
    try {
      const { documents } = await aiRelated({ text: text.slice(0, 20000) }, controller.signal);
      const self = currentId();
      const candidates = documents.filter(
        (doc) => doc.id !== self && !selector.values.includes(doc.id),
      );
      list.replaceChildren(
        ...candidates.map((doc) => {
          const item = document.createElement("li");
          const add = document.createElement("button");
          add.type = "button";
          add.className = "ai-related-add";
          const title = document.createElement("span");
          title.textContent = doc.title;
          const score = document.createElement("small");
          score.textContent = `相似度 ${doc.score.toFixed(2)}`;
          add.append("＋ ", title, " ", score);
          add.addEventListener("click", () => {
            if (selector.include(doc)) item.remove();
            if (!list.children.length) list.hidden = true;
          });
          item.append(add);
          return item;
        }),
      );
      list.hidden = candidates.length === 0;
      status.textContent = candidates.length
        ? "点击加入相关文档："
        : "没有找到新的可关联文档。";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      status.textContent = errorMessage(error);
    } finally {
      button.disabled = selector.isLocked;
    }
  });
}
