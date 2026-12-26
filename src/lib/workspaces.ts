import type { DocumentSummary } from "./documents";
export interface WorkspaceQuestion {
  id: string;
  text: string;
  done: boolean;
}
export interface WorkspacePosition {
  id: string;
  x: number;
  y: number;
}
export interface WorkspaceInput {
  title: string;
  description: string;
  documentIds: string[];
  questions: WorkspaceQuestion[];
  positions: WorkspacePosition[];
}
export interface Workspace extends WorkspaceInput {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export const emptyWorkspace = (): WorkspaceInput => ({
  title: "",
  description: "",
  documentIds: [],
  questions: [],
  positions: [],
});
export function moveDocument(
  ids: string[],
  id: string,
  direction: -1 | 1,
): string[] {
  const index = ids.indexOf(id),
    next = index + direction;
  if (index < 0 || next < 0 || next >= ids.length) return [...ids];
  const result = [...ids];
  [result[index], result[next]] = [result[next], result[index]];
  return result;
}
export function removeDocument(
  state: WorkspaceInput,
  id: string,
): WorkspaceInput {
  return {
    ...state,
    documentIds: state.documentIds.filter((value) => value !== id),
    positions: state.positions.filter((value) => value.id !== id),
  };
}
export function boundedPosition(
  id: string,
  x: number,
  y: number,
): WorkspacePosition {
  const bound = (value: number) =>
    Number.isFinite(value) ? Math.max(-100000, Math.min(100000, value)) : 0;
  return { id, x: bound(x), y: bound(y) };
}
export function validateWorkspace(state: WorkspaceInput): string {
  const size = (value: string) => [...value].length;
  if (!state.title.trim() || size(state.title) > 160)
    return "请填写 1–160 字的主题标题。";
  if (size(state.description) > 4000) return "主题说明最多 4000 字。";
  if (
    state.documentIds.length > 100 ||
    new Set(state.documentIds).size !== state.documentIds.length ||
    state.documentIds.some((id) => !/^[a-f0-9]{32}$/.test(id))
  )
    return "文档选择必须唯一，最多 100 篇。";
  if (
    state.questions.length > 50 ||
    new Set(state.questions.map((q) => q.id)).size !== state.questions.length ||
    state.questions.some(
      (q) =>
        !/^[A-Za-z0-9_-]{1,80}$/.test(q.id) ||
        !q.text.trim() ||
        size(q.text) > 1000 ||
        typeof q.done !== "boolean",
    )
  )
    return "问题内容不能为空，每条最多 1000 字，最多 50 条。";
  if (
    state.positions.length > 100 ||
    new Set(state.positions.map((p) => p.id)).size !== state.positions.length ||
    state.positions.some(
      (p) =>
        !state.documentIds.includes(p.id) ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        Math.abs(p.x) > 100000 ||
        Math.abs(p.y) > 100000,
    )
  )
    return "画布位置无效，请重新整理节点。";
  return "";
}
export interface WorkspaceMerge {
  merged: WorkspaceInput;
  /** What the other side changed and the merge keeps. */
  incoming: string[];
  /** Changed on both sides: the local wording is used, the other one would be lost. */
  overlaps: string[];
}
const quoted = (text: string) => {
  const characters = Array.from(text.replace(/\s+/gu, " ").trim());
  return `「${characters.slice(0, 60).join("")}${characters.length > 60 ? "…" : ""}」`;
};
/** Start from the side that rearranged things, then add what only the other side has. */
function mergeOrder(base: string[], local: string[], latest: string[], keep: Set<string>) {
  const shared = (ids: string[]) => ids.filter((id) => base.includes(id) && local.includes(id) && latest.includes(id)).join();
  const [first, second] = shared(local) === shared(base) ? [latest, local] : [local, latest];
  const result = [...first];
  second.forEach((id, index) => {
    // Each extra item goes right after the one it followed on its own side.
    if (!result.includes(id)) result.splice(index ? result.indexOf(second[index - 1]) + 1 : 0, 0, id);
  });
  return result.filter((id) => keep.has(id));
}
/** Three-way merge: an edit here must never undo a different edit saved elsewhere. */
export function mergeWorkspace(
  base: WorkspaceInput,
  local: WorkspaceInput,
  latest: WorkspaceInput,
  titleOf: (id: string) => string = () => "一篇文档",
): WorkspaceMerge {
  const incoming: string[] = [], overlaps: string[] = [];
  const text = (name: string, was: string, mine: string, theirs: string) => {
    if (theirs === was || theirs === mine) return mine;
    if (mine === was) {
      incoming.push(`${name}改为${quoted(theirs) === "「」" ? "空白" : quoted(theirs)}`);
      return theirs;
    }
    overlaps.push(`${name}：这里写的是${quoted(mine)}，另一处写的是${quoted(theirs)}`);
    return mine;
  };
  const title = text("标题", base.title, local.title, latest.title);
  const description = text("说明", base.description, local.description, latest.description);

  const documents = new Set<string>();
  for (const id of new Set([...local.documentIds, ...latest.documentIds])) {
    const was = base.documentIds.includes(id), mine = local.documentIds.includes(id), theirs = latest.documentIds.includes(id);
    if (mine && theirs || !was) documents.add(id);
    if (!was && theirs && !mine) incoming.push(`加入了《${titleOf(id)}》`);
    if (was && mine && !theirs) incoming.push(`移除了《${titleOf(id)}》`);
  }

  const find = (side: WorkspaceInput, id: string) => side.questions.find((question) => question.id === id);
  const questions = new Map<string, WorkspaceQuestion>();
  for (const id of new Set([...local.questions, ...latest.questions].map((question) => question.id))) {
    const was = find(base, id), mine = find(local, id), theirs = find(latest, id);
    const edited = (side: WorkspaceQuestion) => side.text !== was?.text || side.done !== was?.done;
    if (mine && theirs) {
      const done = theirs.done === (was?.done ?? theirs.done) ? mine.done : theirs.done;
      if (was && theirs.done !== was.done && mine.done === was.done)
        incoming.push(`${theirs.done ? "完成了" : "重新打开了"}问题${quoted(theirs.text)}`);
      questions.set(id, { id, done, text: text("一个问题", was?.text ?? theirs.text, mine.text, theirs.text) });
    } else if (mine) {
      // Deleted elsewhere: follow that, unless this side rewrote it meanwhile.
      if (!was || edited(mine)) questions.set(id, { ...mine });
      if (was && edited(mine)) overlaps.push(`问题${quoted(mine.text)}：这里有修改，另一处已删除`);
      else if (was) incoming.push(`删除了问题${quoted(mine.text)}`);
    } else if (theirs) {
      if (!was) incoming.push(`新增了问题${quoted(theirs.text)}`);
      // Deleted here but rewritten elsewhere: keeping it is the choice that loses nothing.
      else if (edited(theirs)) incoming.push(`修改了你删除的问题${quoted(theirs.text)}，已保留`);
      if (!was || edited(theirs)) questions.set(id, { ...theirs });
    }
  }

  const place = (side: WorkspaceInput, id: string) => side.positions.find((position) => position.id === id);
  const same = (a?: WorkspacePosition, b?: WorkspacePosition) => a?.x === b?.x && a?.y === b?.y;
  const positions = [...documents].flatMap((id) => {
    const mine = place(local, id), theirs = place(latest, id);
    const chosen = same(mine, place(base, id)) ? theirs : mine;
    return chosen ? [{ ...chosen }] : [];
  });
  const ids = (side: WorkspaceInput) => side.questions.map((question) => question.id);
  return {
    merged: {
      title,
      description,
      documentIds: mergeOrder(base.documentIds, local.documentIds, latest.documentIds, documents),
      questions: mergeOrder(ids(base), ids(local), ids(latest), new Set(questions.keys())).map((id) => questions.get(id)!),
      positions,
    },
    incoming,
    overlaps,
  };
}
export function resolveWorkspaceDocuments(
  ids: string[],
  documents: DocumentSummary[],
) {
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  return ids.map((id) => {
    const document = byId.get(id);
    const availability =
      !document || document.status === "trash"
        ? "unavailable"
        : document.status;
    return { id, document, availability };
  });
}

/** Keep valid choices, giving a newly available second article its own pane. */
export function comparisonSelection(
  ids: string[],
  previous: string[],
): [string, string] {
  const left = ids.includes(previous[0]) ? previous[0] : ids[0] || "";
  const right =
    ids.includes(previous[1]) && previous[1] !== left
      ? previous[1]
      : ids.find((id) => id !== left) || left;
  return [left, right];
}

/** Never describe a working title as the title of its published snapshot. */
export function workspaceDocumentChoices(
  live: DocumentSummary[],
  published: DocumentSummary[],
): DocumentSummary[] {
  const snapshots = new Map(
    published.map((document) => [document.id, document]),
  );
  return live.map((document) => {
    if (document.status !== "published") return { ...document };
    const snapshot = snapshots.get(document.id);
    return {
      ...document,
      title: snapshot?.title || "已发布文档（标题暂不可用）",
    };
  });
}
