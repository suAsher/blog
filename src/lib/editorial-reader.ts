export function parseCodeCaption(text: string, lineCount: number) {
  if (text.length > 240 || lineCount < 1 || lineCount > 1000) return null;
  const match =
    /^代码文件：[\s`]*([\w./-]{1,120})`?(?:[；;]\s*重点行：[\s`]*([\d, -]+)`?)?\s*$/.exec(
      text.trim().replace(/。$/, ""),
    );
  if (
    !match ||
    match[1].split("/").some((part) => !part || part === ".." || part === ".")
  )
    return null;
  const highlights = new Set<number>();
  for (const token of (match[2] || "").split(",").filter(Boolean)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(token.trim());
    if (!range) return null;
    const first = Number(range[1]),
      last = Number(range[2] || first);
    if (first < 1 || last < first || last > lineCount || last - first > 100)
      return null;
    for (let line = first; line <= last; line++) highlights.add(line);
  }
  return {
    filename: match[1],
    highlights: [...highlights].sort((a, b) => a - b),
  };
}

/** The line that courses put first: a way back to the contents and "第 20 章 · 第 5 节". */
export const isChapterPlace = (text: string) =>
  /^返回分章目录\s*·\s*第 ?\d+ ?章[\s·第节\d]*$/.test(text.trim());

/** "Go 100｜重试之前…" reads as a small line above a headline; its number is the
 * article's place in a course. */
export function titleParts(title: string): { kicker: string; headline: string; number: string } {
  const [, kicker = "", headline = ""] = /^(.{1,40}?)｜(.+)$/su.exec(title) || [];
  if (!kicker.trim() || !headline.trim()) return { kicker: "", headline: title, number: "" };
  return { kicker, headline, number: /(?:^|\s)(\d{1,3})$/.exec(kicker.trim())?.[1] || "" };
}

function letters(value: string, limit = Infinity): string[] {
  const found: string[] = [];
  for (const character of value) {
    if (found.length >= limit) break;
    if (/[\p{L}\p{N}]/u.test(character)) found.push(character.toLowerCase());
  }
  return found;
}

/** Whether a summary mostly restates how the text starts. Same rule as
 * repeatsOpening in auth/public/present.go. */
export function summaryRepeats(summary: string, opening: string): boolean {
  const pairs = (list: string[]) => list.slice(1).map((letter, index) => list[index] + letter);
  const known = new Set(pairs(letters(opening, 260)));
  const words = pairs(letters(summary));
  return !words.length || words.filter((pair) => known.has(pair)).length * 2 >= words.length;
}

export function repeatsOpening(summary: string, body: Element): boolean {
  let opening = "";
  for (const block of body.children) {
    if (opening.length > 600) break;
    if (!block.matches("pre, .code-container")) opening += ` ${block.textContent || ""}`;
  }
  return summaryRepeats(summary, opening);
}
