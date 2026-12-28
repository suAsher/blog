import type { ContentFacet, SearchArticle } from "./search";
import { clearPrivateSession, explicitLogoutInProgress } from './auth-lifecycle';

export interface DocumentContent {
  title: string;
  description: string;
  date: string;
  tags: string[];
  category: string;
  cover: string;
  source: string;
  kind?: "article" | "note";
  maturity?: "" | "growing" | "evergreen";
  visibility?: "" | "public";
  series?: string;
  related?: string[];
}
export interface DocumentSummary extends SearchArticle {
  status: "draft" | "published" | "trash";
  version: number;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  hasUnpublishedChanges: boolean;
}
export interface DocumentDetail extends DocumentSummary {
  source: string;
  html: string;
  passageRevision?: string;
  headings: { depth: number; slug: string; text: string }[];
  sourcePath?: string;
}
export interface Quota {
  usedBytes: number;
  freeBytes: number;
  reserveBytes: number;
  maxUploadBytes: number;
  maxImageBytes: number;
  maxSourceBytes: number;
}
export interface DocumentList {
  documents: DocumentSummary[];
  total: number;
  tags: ContentFacet[];
  categories: ContentFacet[];
  series: ContentFacet[];
  topics?: { title: string; chapters: { key: string; title: string }[] }[];
  stats: { draft: number; published: number; trash: number };
  quota: Quota;
}
export interface ImportReport {
  imported: DocumentSummary[];
  skipped: { path: string; message: string }[];
  unresolvedImages: { document: string; path: string }[];
  warnings: string[];
  quota: Quota;
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public data?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
export async function requestJSON<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: "same-origin" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new ApiError(
      "连接暂时不可用，请检查网络后重试。当前编辑不会丢失。",
      0,
    );
  }
  if (response.status === 401) {
    const cleared = explicitLogoutInProgress() ? true : await clearPrivateSession('expired');
    const next = location.pathname + location.search + (location.hash || '');
    if (!explicitLogoutInProgress()) {
      location.assign(`/login/?next=${encodeURIComponent(next)}${cleared ? '' : '&cleanup=incomplete'}`);
    }
    throw new ApiError("登录已过期，请重新登录。", 401);
  }
  let payload: { ok?: boolean; data?: T; message?: string; code?: string };
  try {
    payload = await response.json();
  } catch {
    throw new ApiError("服务暂时不可用，请稍后重试。", response.status);
  }
  if (!response.ok || payload.ok !== true)
    throw new ApiError(
      payload.message || "操作没有完成，请稍后重试。",
      response.status,
      payload.code,
      payload.data,
    );
  return payload.data as T;
}
export function jsonRequest(method: string, data: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}
export const documentHref = (id: string) =>
  `/articles/${encodeURIComponent(id)}/`;
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.max(0, bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export interface UnavailableDocument {
  id: string;
  state: "trash" | "deleted";
}
/** The documents a refused change named as gone; empty for every other failure. */
export function unavailableDocuments(error: unknown): UnavailableDocument[] {
  if (!(error instanceof ApiError) || error.code !== "DOCUMENTS_UNAVAILABLE") return [];
  const listed = (error.data as { unavailable?: { id: string; state: string }[] } | undefined)?.unavailable ?? [];
  return listed.map(({ id, state }) => ({ id, state: state === "trash" ? "trash" : "deleted" }));
}
/** "《甲》在垃圾箱里，《乙》已永久删除", ready for a sentence that says what to do next. */
export function describeUnavailable(items: UnavailableDocument[], titleOf: (id: string) => string): string {
  return ([["trash", "在垃圾箱里"], ["deleted", "已永久删除"]] as const).flatMap(([state, words]) => {
    const group = items.filter((item) => item.state === state);
    if (!group.length) return [];
    return group.slice(0, 5).map(({ id }) => `《${titleOf(id)}》`).join("、") + (group.length > 5 ? ` 等 ${group.length} 篇` : "") + words;
  }).join("，");
}
