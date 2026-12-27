import type { DocumentSummary } from "./documents";

/** Finds an article among its series, which the server lists in chapter order. */
export function seriesNeighbors(
  documents: Pick<DocumentSummary, "id" | "title">[],
  current: string,
) {
  const at = documents.findIndex((item) => item.id === current);
  if (at < 0 || documents.length < 2) return null;
  return {
    index: at + 1,
    total: documents.length,
    previous: documents[at - 1] ?? null,
    next: documents[at + 1] ?? null,
  };
}

export const seriesHref = (series: string) =>
  `/articles/?series=${encodeURIComponent(series)}`;
