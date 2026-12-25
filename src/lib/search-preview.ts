import type { SearchArticle } from "./search";

// Match the server's folding of fullwidth ASCII without changing character offsets.
export function foldSearchText(text: string) {
  return text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();
}

/** Question cards and citations are stored as code; show the words people wrote. */
export function readableSource(source: string): string {
  let text = source
    .replace(/\[\[[^\[\]|]*\|([^\[\]]*)\]\]/g, "$1")
    // A cut-off excerpt can start or end inside a citation.
    .replace(/(?:\[\[)?[a-f0-9]{8,32}#[\w-]+(?:\|([^\[\]]*)\]\])?/g, "$1");
  if (!/"(?:question|answer)"\s*:/.test(text)) return text;
  text = text
    .replace(/`*recall\s*(?=\{)/g, "")
    .replace(/\{?\s*"question"\s*:\s*"/g, "问题：")
    .replace(/"\s*,\s*"answer"\s*:\s*"/g, " 解释：")
    .replace(/"\s*,\s*"source"\s*:\s*"[^"\s]*(?:"\s*\}?)?/g, "")
    .replace(/"\s*\}/g, "")
    .replace(/\\n/g, " ")
    .replace(/\\(["\\/])/g, "$1");
  return text;
}

/** Prefer a body hit to the static abstract. A match can span several fields. */
export function resultExcerpt(
  article: Pick<SearchArticle, "body" | "description" | "tags" | "category">,
  query: string,
): string {
  const tokens = foldSearchText(query).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return article.description;
  const sources = [
    readableSource(article.body || ""),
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

/** Copied names often arrive with quotes. Undefined when there is nothing to take off. */
export function withoutQuotes(query: string): string | undefined {
  const bare = query
    .replace(/["“”„`「」『』]/g, " ")
    .replace(/(^|\s)['‘’]+|['‘’]+(?=\s|$)/g, "$1")
    .replace(/\s+/g, " ").trim();
  return bare && bare !== query.trim() ? bare : undefined;
}

export function draftSearchHref(query: string) {
  return "/manage/?" + new URLSearchParams({ status: "draft", q: query.trim() });
}
