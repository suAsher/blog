import { requestJSON } from "./documents";

export interface AiStatus {
  enabled: boolean;
  chat: boolean;
  model?: string;
  chunks: number;
  documents: number;
  updatedAt?: string;
  indexing: boolean;
  truncated: boolean;
  lastError?: string;
  pending: number;
}

export interface AiHit {
  id: string;
  title: string;
  anchor: string;
  heading?: string;
  text: string;
  score: number;
}

export interface AiAnswer {
  answer: string;
  sources: AiHit[];
}

export interface AiRelated {
  id: string;
  title: string;
  score: number;
}

const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  requestJSON<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

export const aiStatus = () => requestJSON<AiStatus>("/api/ai/status");
export const aiReindex = () => post<AiStatus>("/api/ai/reindex", {});
export const aiSearch = (query: string, signal?: AbortSignal) =>
  post<{ hits: AiHit[] }>("/api/ai/search", { query, limit: 12 }, signal);
export const aiAsk = (question: string, signal?: AbortSignal) =>
  post<AiAnswer>("/api/ai/ask", { question }, signal);
export const aiRelated = (
  input: { id?: string; text?: string },
  signal?: AbortSignal,
) => post<{ documents: AiRelated[] }>("/api/ai/related", { ...input, limit: 8 }, signal);

/** Reader URL that jumps to the exact passage of a hit. */
export function passageURL(hit: Pick<AiHit, "id" | "anchor">): string {
  const id = /^[a-f0-9]{32}$/.test(hit.id) ? hit.id : "";
  const anchor = /^passage-[a-z0-9-]+$/.test(hit.anchor) ? `#${hit.anchor}` : "";
  return `/articles/${id}/${anchor}`;
}

export type AnswerSegment =
  | { type: "text"; text: string }
  | { type: "cite"; index: number };

/**
 * Split model output into plain text and [n] citations. Citations outside the
 * source range stay as literal text, so a model cannot invent a link target.
 */
export function parseCitations(answer: string, sourceCount: number): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  const pattern = /\[(\d{1,2})\]/g;
  let last = 0;
  for (const match of answer.matchAll(pattern)) {
    const index = Number(match[1]);
    if (index < 1 || index > sourceCount) continue;
    if (match.index > last)
      segments.push({ type: "text", text: answer.slice(last, match.index) });
    segments.push({ type: "cite", index });
    last = match.index + match[0].length;
  }
  if (last < answer.length) segments.push({ type: "text", text: answer.slice(last) });
  return segments;
}

export function describeStatus(status: AiStatus): string {
  if (!status.enabled)
    return "AI 功能未启用。在服务端配置 AI_BASE_URL 与 AI_EMBED_MODEL 后即可使用。";
  if (status.indexing)
    return `正在建立索引，还剩 ${status.pending} 段待处理…`;
  const parts = [`已索引 ${status.documents} 篇已发布文档、${status.chunks} 个段落`];
  if (status.truncated) parts.push("已达到索引容量上限，部分段落未纳入");
  if (status.lastError) parts.push(`上次更新失败：${status.lastError}`);
  if (!status.chat) parts.push("未配置问答模型，仅提供语义检索");
  return parts.join(" · ");
}
