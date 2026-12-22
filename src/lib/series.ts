import type { DocumentSummary } from "./documents";

const order = new Intl.Collator("zh-CN", { numeric: true });

/** Numbered titles carry the reading order; the ID keeps equal titles stable. */
export function seriesNeighbors(
  documents: Pick<DocumentSummary, "id" | "title">[],
  current: string,
) {
  const sorted = [...documents].sort(
    (a, b) => order.compare(a.title, b.title) || a.id.localeCompare(b.id),
  );
  const at = sorted.findIndex((item) => item.id === current);
  if (at < 0 || sorted.length < 2) return null;
  return {
    index: at + 1,
    total: sorted.length,
    previous: sorted[at - 1] ?? null,
    next: sorted[at + 1] ?? null,
  };
}

export const seriesHref = (series: string) =>
  `/articles/?series=${encodeURIComponent(series)}`;
