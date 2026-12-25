import { dailyDocumentHref } from "../lib/daily";
import type { DocumentDetail } from "../lib/documents";
import { element } from "./shared";

/** Says which note was saved, and stops saying so once the next one is being written. */
export function noteStatus(status: HTMLElement) {
  let last: DocumentDetail | undefined;
  const link = (label: string, doc: DocumentDetail) => {
    const target = element("a", "quiet-link mint", label);
    target.href = dailyDocumentHref(doc);
    return target;
  };
  return {
    saved(doc: DocumentDetail, hint = "") {
      last = doc;
      status.replaceChildren(`《${doc.title}》已保存为草稿。${hint}`, link("继续编辑 →", doc));
    },
    writing() {
      if (!last) return;
      const doc = last;
      last = undefined;
      status.replaceChildren(`这一条还没有保存。上一条《${doc.title}》已保存，`, link("继续编辑上一条 →", doc));
    },
  };
}
