import type { SearchArticle } from "./search";

// Match the server's folding of fullwidth ASCII without changing character offsets.
export function foldSearchText(text: string) {
  return text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();
}

/** Prefer a body hit to the static abstract. A match can span several fields. */
export function resultExcerpt(
  article: Pick<SearchArticle, "body" | "description" | "tags" | "category">,
  query: string,
): string {
  const tokens = foldSearchText(query).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return article.description;
  const sources = [
    article.body || "",
    article.description,
    [...(article.tags || []).map(tag => "#" + tag), article.category].filter(Boolean).join(" · "),
  ];
  for (const source of sources) {
    const folded = foldSearchText(source);
    for (const token of tokens) {
      const at = folded.indexOf(token);
      if (at < 0) continue;
      const from = Math.max(at - 22, 0), to = at + token.length + 78;
      return (from ? "…" : "") + source.slice(from, to).replace(/\s+/g, " ").trim() + (to < source.length ? "…" : "");
    }
  }
  return article.description;
}

export function draftSearchHref(query: string) {
  return "/manage/?" + new URLSearchParams({ status: "draft", q: query.trim() });
}
