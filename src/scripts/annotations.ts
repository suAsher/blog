import {
  ApiError,
  jsonRequest,
  requestJSON,
  type DocumentDetail,
} from "../lib/documents";
import {
  annotationNoteContent,
  createQuoteResolver,
  createQuoteSelector,
  type Annotation,
  type QuoteSelector,
} from "../lib/annotations";
import { shanghaiToday } from "../lib/quick-note";
import { openRecallComposer } from "./recall-composer";
import { toast } from "./shared";
import { DRAFTS, holdDraft, isMember, pageOwner, turned } from "../reader-kit/owner";

type TextSlice = { node: Text; start: number; end: number };
type HighlightAPI = { highlights: Map<string, unknown> };
let dispose: (() => void) | undefined;
const highlightNames = [
  "annotation-mint",
  "annotation-violet",
  "annotation-amber",
  "annotation-current",
];
function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  className = "",
) {
  const value = document.createElement(tag);
  value.textContent = text;
  value.className = className;
  return value;
}
function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(value) {
      return value.parentElement?.closest(
        'button,script,style,[hidden],[aria-hidden="true"],[data-reader-tools],.explore-widget,.recall-widget',
      )
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  for (let value = walker.nextNode(); value; value = walker.nextNode())
    nodes.push(value as Text);
  return nodes;
}
function projection(article: HTMLElement) {
  let source = "";
  const slices: TextSlice[] = textNodes(article).map((value) => {
    const start = source.length;
    source += value.data;
    return { node: value, start, end: source.length };
  });
  return { source, slices };
}
function sourceOffset(article: HTMLElement, container: Node, offset: number) {
  const before = document.createRange();
  before.selectNodeContents(article);
  before.setEnd(container, offset);
  return textNodes(before.cloneContents()).reduce(
    (sum, value) => sum + value.data.length,
    0,
  );
}
function sourceRange(
  slices: TextSlice[],
  start: number,
  end: number,
): Range | undefined {
  const first = slices.find((value) => value.end > start),
    last = slices.find((value) => value.end >= end && value.start < end);
  if (!first || !last) return;
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}
function highlight(name: string, ranges: Range[]) {
  const css = globalThis.CSS as typeof CSS & Partial<HighlightAPI>;
  const constructor = (
    globalThis as typeof globalThis & {
      Highlight?: new (...ranges: Range[]) => unknown;
    }
  ).Highlight;
  if (css?.highlights && constructor)
    css.highlights.set(name, new constructor(...ranges));
}
function clearHighlights() {
  const css = globalThis.CSS as typeof CSS & Partial<HighlightAPI>;
  highlightNames.forEach((name) => css?.highlights?.delete(name));
}

/** A question card that cites one of this article's annotations. */
interface AnnotationCard {
  annotationId: string;
  documentId: string;
  title: string;
  status: DocumentDetail["status"];
}
function cardLinks(cards: AnnotationCard[]) {
  const row = node("p", `已有 ${cards.length} 张问题卡：`, "annotation-cards");
  for (const card of cards) {
    const draft = card.status !== "published";
    const label = draft ? "打开问题卡草稿" : "打开问题卡";
    const link = node(
      "a",
      cards.length > 1 ? `${label}「${card.title.replace(/^问题卡 · /, "")}」` : label,
      "annotation-note-link",
    );
    link.title = card.title;
    link.href = draft ? `/manage/?id=${card.documentId}` : `/articles/${card.documentId}/`;
    row.append(link);
  }
  return row;
}

/** A note that is being written. It is kept with the rest of the account's copy
 * in this browser: put away when somebody signs out, given back when they return. */
interface Draft { document: string; id?: string; version?: number; quote: QuoteSelector; body: string; color: string; at: number }
const drafts = (): Record<string, Draft> => { try { return JSON.parse(localStorage.getItem(DRAFTS) || "{}") || {}; } catch { return {}; } };
const nameOf = (document: string, quote: QuoteSelector, id?: string) => `${document}:${id || quote.exact.slice(0, 80)}`;
function keepDraft(name: string, draft?: Draft): boolean {
  if (turned()) return false;
  try {
    const all = drafts();
    if (draft) all[name] = draft; else delete all[name];
    if (Object.keys(all).length) localStorage.setItem(DRAFTS, JSON.stringify(all)); else localStorage.removeItem(DRAFTS);
    document.dispatchEvent(new CustomEvent("asher:drafts"));
    return true;
  } catch { return false; }
}

/** Called only after a live, published document has been rendered. */
export function initAnnotations(
  documentId: string,
  _publishedVersion?: number,
) {
  dispose?.();
  const section = document.getElementById("annotations");
  const articleNode = document.getElementById("article-body");
  if (!section || !articleNode || !/^[a-f0-9]{32}$/.test(documentId)) return;
  const article: HTMLElement = articleNode;
  const controller = new AbortController(),
    signal = controller.signal;
  const capture = document.getElementById(
    "annotation-capture",
  ) as HTMLButtonElement;
  const reload = document.getElementById(
    "annotation-reload",
  ) as HTMLButtonElement;
  const status = document.getElementById("annotation-status")!;
  const panel = document.getElementById("annotation-panel") as HTMLDialogElement;
  const feedback = document.getElementById("annotation-feedback")!;
  const title = document.getElementById("annotation-editor-title")!;
  const form = document.getElementById("annotation-editor") as HTMLFormElement;
  const body = document.getElementById(
    "annotation-body",
  ) as HTMLTextAreaElement;
  const color = document.getElementById(
    "annotation-color",
  ) as HTMLSelectElement;
  const quoteView = document.getElementById("annotation-selected-quote")!;
  const save = document.getElementById("annotation-save") as HTMLButtonElement;
  const list = document.getElementById("annotation-list")!;
  const quickNote = node("button", "随手记", "reader-tool reader-quick-note");
  quickNote.dataset.requires = "editor";
  quickNote.type = "button";
  quickNote.setAttribute("aria-label", "新建随手记");
  quickNote.addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("quick-capture:open"));
  }, { signal });
  document.querySelector(".reader-toolbar > div")?.append(quickNote);
  let annotations: Annotation[] = [],
    cards: AnnotationCard[] = [],
    selected: QuoteSelector | null = null;
  let editing: Annotation | undefined,
    activeQuote: QuoteSelector | null = null,
    busy = false;
  let editingMissing = false;
  let selectedRange: Range | undefined;
  let returnFocus: HTMLElement = article;
  let readingY = 0;
  let mutationGeneration = 0;
  let loadGeneration = 0;
  let loaded = false;
  let { source, slices } = projection(article);
  let resolve = createQuoteResolver(source);
  const refreshProjection = () => {
    const next = projection(article);
    if (next.source !== source) resolve = createQuoteResolver(next.source);
    ({ source, slices } = next);
  };
  section.hidden = false;
  /* What is written is kept from the first word on, not only when it is saved. */
  const savedNote = node("p", "", "annotation-saved");
  savedNote.setAttribute("role", "status");
  body.after(savedNote);
  let draftTimer: ReturnType<typeof setTimeout> | undefined, resumed = "";
  const whose = pageOwner();
  // A draft that is gone on with keeps its name, whatever has become of its note.
  const draftName = () => resumed || (activeQuote ? nameOf(documentId, activeQuote, editing?.id) : "");
  const changedWords = () => body.value !== (editing?.body || "");
  function storeDraft() {
    clearTimeout(draftTimer);
    if (!panel.open || !activeQuote) return;
    if (turned()) { if (changedWords()) holdDraft(whose, draftName(), { document: documentId, id: editing?.id, version: editing?.version, quote: activeQuote, body: body.value, color: color.value, at: Date.now() }); return; }
    if (!isMember()) return;
    const kept = changedWords()
      ? keepDraft(draftName(), { document: documentId, id: editing?.id, version: editing?.version, quote: activeQuote, body: body.value, color: color.value, at: Date.now() })
      : keepDraft(draftName());
    savedNote.textContent = !changedWords() ? "" : kept ? "草稿已存在这个浏览器里，点「保存」后存到账号。" : "浏览器没有允许保存草稿，离开前请点「保存」。";
  }
  body.addEventListener("input", () => { clearTimeout(draftTimer); draftTimer = setTimeout(storeDraft, 600); }, { signal });
  for (const kind of ["pagehide", "asher:gather", "asher:turn"]) window.addEventListener(kind, storeDraft, { signal });
  const waiting = node("div", "", "annotation-drafts");
  waiting.hidden = true;
  list.before(waiting);
  function offerDrafts() {
    const mine = Object.entries(drafts()).filter(([, draft]) => draft.document === documentId).sort((a, b) => b[1].at - a[1].at)[0];
    waiting.hidden = !mine || panel.open;
    if (!mine) return;
    const [name, draft] = mine, row = node("div"), go = node("button", "接着写", "button button-primary"), drop = node("button", "不要了", "button");
    go.type = drop.type = "button";
    go.addEventListener("click", () => {
      const latest = draft.id ? annotations.find((item) => item.id === draft.id) : undefined;
      begin(draft.quote, latest);
      resumed = name;
      body.value = draft.body; color.value = draft.color || "mint";
      // Changed elsewhere since the writing began: that version is shown beside these words.
      if (latest && draft.version && latest.version !== draft.version && latest.body !== draft.body) showOther(latest);
      if (draft.id && !latest) { editingMissing = true; missing(); }
      storeDraft(); offerDrafts();
    });
    drop.addEventListener("click", () => { keepDraft(name); offerDrafts(); });
    row.append(go, drop);
    waiting.replaceChildren(node("p", `有一条批注上次没有写完：${draft.body.slice(0, 120)}`), row);
  }
  /** What another device has written in the meantime, beside what is written here. */
  const other = node("div", "", "annotation-other");
  other.hidden = true;
  savedNote.after(other);
  function showOther(latest: Annotation) {
    const mine = body.value, row = node("div"), take = node("button", "改用另一台的", "button"), both = node("button", "两段合在一起", "button");
    take.type = both.type = "button";
    const settle = (words: string, said: string) => { body.value = words; other.hidden = true; storeDraft(); message(said); body.focus(); };
    take.addEventListener("click", () => settle(latest.body, "已换成另一台设备的文字，点「保存修改」生效。"));
    both.addEventListener("click", () => settle([mine, latest.body].filter(Boolean).join("\n"), "两段已合在一起，改好后点「保存修改」。"));
    row.append(take, both);
    other.replaceChildren(node("strong", "另一台设备上的版本"), node("p", latest.body || "（没有写字，只有高亮）"), row);
    other.hidden = false;
    message("这条批注在另一台设备上也改过。直接保存会用你现在写的，也可以先选下面的版本。", true);
  }
  /** The note was deleted elsewhere: the words can still become one of their own. */
  function missing() {
    message("这条批注已经在另一台设备上删除。可以把你写的另存为一条新批注，或者取消，保持删除。", true);
    save.disabled = busy;
    save.textContent = "另存为新批注";
  }
  function message(text: string, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }
  function setBusy(value: boolean) {
    busy = value;
    form
      .querySelectorAll<
        | HTMLInputElement
        | HTMLButtonElement
        | HTMLTextAreaElement
        | HTMLSelectElement
      >("input,button,textarea,select")
      .forEach((control) => {
        control.disabled = value;
      });
    save.disabled = value;
    capture.disabled = value || !selected;
    reload.disabled = value;
  }
  function report(error: unknown) {
    const conflict = error instanceof ApiError && error.status === 409;
    if (panel.open && editing && error instanceof ApiError && (conflict || error.status === 404)) { void load(); return; }
    message(
      conflict
        ? "批注版本冲突：另一处已经修改。当前输入已保留；请重新读取后检查并重试。"
        : `${error instanceof Error ? error.message : "操作没有完成。"} 当前输入已保留。`,
      true,
    );
    reload.hidden = false;
  }
  function clearSelection() {
    selected = null;
    selectedRange = undefined;
    capture.hidden = true;
    capture.disabled = true;
  }
  function placeCapture() {
    if (!selectedRange || capture.hidden) return;
    const box = selectedRange.getBoundingClientRect();
    const gap = 10;
    const width = capture.offsetWidth;
    const height = capture.offsetHeight;
    const x = box.left + (box.width - width) / 2;
    const y = box.top >= height + gap * 2 ? box.top - height - gap : box.bottom + gap;
    capture.style.left = `${Math.max(gap, Math.min(x, document.documentElement.clientWidth - width - gap))}px`;
    capture.style.top = `${Math.max(gap, Math.min(y, window.innerHeight - height - gap))}px`;
  }
  /** Where the annotated words, or the card being edited, sit on screen. */
  let anchor = { top: 0, bottom: 0 };
  /** Narrow windows show the panel as a sheet along the bottom edge. */
  const sheet = window.matchMedia("(max-width: 900px)");
  function sizePanel() {
    const viewport = window.visualViewport;
    if (!panel.open) return;
    panel.style.setProperty("--annotation-gutter", `${article.getBoundingClientRect().left}px`);
    panel.style.removeProperty("--annotation-top");
    panel.style.removeProperty("--annotation-room");
    panel.classList.remove("is-tight");
    let height = panel.offsetHeight;
    // Level with the words when there is room beside them; otherwise clear of them.
    let top = anchor.top - 24;
    if (sheet.matches) top = 16;
    else if (panel.getBoundingClientRect().right > article.getBoundingClientRect().left) {
      const above = anchor.top - 28;
      const below = window.innerHeight - anchor.bottom - 28;
      const room = Math.max(above, below);
      if (height > room) {
        panel.classList.add("is-tight");
        // A passage that fills the window leaves no free side; then only its end is covered.
        if (room >= 220) panel.style.setProperty("--annotation-room", `${Math.floor(room)}px`);
        height = panel.offsetHeight;
      }
      top = height <= below || room < 220 ? anchor.bottom + 12 : anchor.top - height - 12;
    }
    const lowest = window.innerHeight - height - 16;
    panel.style.setProperty("--annotation-top", `${Math.round(Math.max(16, Math.min(top, lowest)))}px`);
    if (!viewport) return;
    panel.style.setProperty("--annotation-height", `${viewport.height}px`);
    const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    panel.style.setProperty("--annotation-inset", `${inset}px`);
  }
  function begin(quote: QuoteSelector, annotation?: Annotation) {
    if (busy || panel.open) return;
    readingY = window.scrollY;
    returnFocus = annotation && document.activeElement instanceof HTMLElement
      ? document.activeElement : article;
    const { top, bottom } = (selectedRange ?? (returnFocus.closest("li") || returnFocus)).getBoundingClientRect();
    anchor = { top, bottom };
    if (selectedRange) highlight("annotation-current", [selectedRange]);
    clearSelection();
    editingMissing = false;
    save.disabled = false;
    activeQuote = quote;
    editing = annotation;
    quoteView.textContent = quote.exact;
    body.value = annotation?.body || "";
    color.value = annotation?.color || "mint";
    save.textContent = annotation ? "保存修改" : "保存批注";
    title.textContent = annotation ? "编辑批注" : "写下批注";
    // Keep status and retry controls inside the active modal on conflicts.
    form.querySelector(".annotation-actions")!.before(feedback);
    message("");
    savedNote.textContent = ""; other.hidden = true;
    reload.hidden = true;
    panel.showModal();
    sizePanel();
    window.getSelection()?.removeAllRanges();
    body.focus({ preventScroll: true });
  }
  function closePanel() {
    panel.close();
    panel.before(feedback);
    highlight("annotation-current", []);
    activeQuote = null; resumed = "";
    editing = undefined;
    editingMissing = false;
    save.disabled = false;
    body.value = "";
    if (returnFocus === article) article.tabIndex = -1;
    returnFocus.focus({ preventScroll: true });
    // Some mobile keyboards pan the layout viewport when focusing the textarea.
    if (window.scrollY !== readingY) window.scrollTo({ top: readingY, behavior: "instant" });
  }
  function cancel() {
    if (busy) return;
    // Cancelling keeps the words as a draft; they are only thrown away on purpose.
    const kept = changedWords() && body.value.trim();
    if (kept) storeDraft(); else keepDraft(draftName());
    closePanel();
    offerDrafts();
    message(kept ? "已取消编辑，写的字留成了草稿，可以接着写或丢掉。" : "已取消编辑。选中正文可继续记录。");
  }
  function jump(annotation: Annotation) {
    refreshProjection();
    const found = resolve(annotation.quote);
    if (found.state !== "matched") return;
    const range = sourceRange(slices, found.start, found.end);
    if (!range) return;
    highlight("annotation-current", [range]);
    const target = range.startContainer.parentElement;
    target?.closest("[data-output-collapsed]")?.dispatchEvent(
      new Event("asher:reveal-output"),
    );
    document.dispatchEvent(new Event("reading:lookup"));
    target?.scrollIntoView({ block: "center", behavior: "instant" });
    article.tabIndex = -1;
    article.focus({ preventScroll: true });
    history.replaceState(null, "", `#annotation-${annotation.id}`);
    message("已定位原文；批注列表保留在正文下方。");
  }
  async function convert(
    annotation: Annotation,
    control: HTMLButtonElement,
    row: HTMLElement,
  ) {
    control.disabled = true;
    try {
      const content = annotationNoteContent(
        annotation,
        document.getElementById("live-title")?.textContent || "阅读摘录",
        shanghaiToday(),
      );
      const note = await requestJSON<DocumentDetail>("/api/documents", {
        ...jsonRequest("POST", content),
        signal,
      });
      if (signal.aborted) return;
      const link = node("a", "打开笔记草稿", "annotation-note-link");
      link.href = `/manage/?id=${encodeURIComponent(note.id)}`;
      row.append(link);
      control.hidden = true;
      message("摘录已保存为新的笔记草稿。");
    } catch (error) {
      if (!signal.aborted) report(error);
    } finally {
      control.disabled = false;
    }
  }
  async function remove(annotation: Annotation, control: HTMLButtonElement) {
    if (control.dataset.confirm !== "true") {
      control.dataset.confirm = "true";
      control.textContent = "确认删除批注";
      const copies = cards.filter((card) => card.annotationId === annotation.id).length;
      if (copies)
        message(`已有 ${copies} 张问题卡保留着这条批注的文字，删除批注不会删除它们。`);
      return;
    }
    control.disabled = true;
    ++mutationGeneration;
    try {
      await requestJSON(`/api/annotations/${annotation.id}`, {
        ...jsonRequest("DELETE", { version: annotation.version }),
        signal,
      });
      if (signal.aborted) return;
      ++mutationGeneration;
      annotations = annotations.filter((item) => item.id !== annotation.id);
      render();
      message("批注已删除。");
      if (!loaded) void load();
    } catch (error) {
      if (!signal.aborted) report(error);
    } finally {
      control.disabled = false;
    }
  }
  function render() {
    refreshProjection();
    clearHighlights();
    const ranges: Record<Annotation["color"], Range[]> = {
      mint: [],
      violet: [],
      amber: [],
    };
    list.replaceChildren(
      ...annotations.map((annotation) => {
        const found = resolve(annotation.quote);
        if (found.state === "matched") {
          const range = sourceRange(slices, found.start, found.end);
          if (range) ranges[annotation.color]?.push(range);
        }
        const row = node("li", "", "annotation-card");
        row.id = `annotation-${annotation.id}`;
        row.dataset.color = annotation.color;
        row.append(
          node("blockquote", annotation.quote.exact, "annotation-quote"),
          node("p", annotation.body, "annotation-thought"),
        );
        const state =
          found.state === "matched"
            ? "已定位原文"
            : found.state === "ambiguous"
              ? "原文有多个匹配，暂不定位"
              : found.state === "stale"
                ? "上下文已变化，暂不定位"
                : "原文已改写或移除，保留最初摘录";
        row.append(node("p", state, "annotation-anchor-state"));
        const actions = node("div", "", "annotation-actions");
        const locate = node("button", "定位原文");
        locate.type = "button";
        locate.disabled = found.state !== "matched";
        locate.addEventListener("click", () => jump(annotation));
        const edit = node("button", "编辑批注", "annotation-edit");
        edit.type = "button";
        edit.addEventListener("click", () =>
          begin(annotation.quote, annotation),
        );
        const excerpt = node("button", "摘录为新笔记");
        excerpt.dataset.requires = "editor";
        excerpt.type = "button";
        excerpt.addEventListener("click", () => {
          void convert(annotation, excerpt, row);
        });
        const existing = cards.filter((card) => card.annotationId === annotation.id);
        const recall = node("button", existing.length ? "再做一张问题卡" : "制作问题卡");
        recall.dataset.requires = "editor";
        recall.type = "button";
        recall.addEventListener("click", () => {
          openRecallComposer(annotation, recall, signal, (note) => {
            cards = [...cards, { annotationId: annotation.id, documentId: note.id, title: note.title, status: note.status }];
            render();
            document.querySelector<HTMLElement>(
              `#annotation-${annotation.id} .annotation-cards a[href$="${note.id}"]`,
            )?.focus();
            message("问题卡已保存为草稿。发布后可在阅读页加入回顾计划。");
          });
        });
        const deletion = node("button", "删除批注");
        deletion.type = "button";
        deletion.addEventListener("click", () => {
          void remove(annotation, deletion);
        });
        actions.append(locate, edit, excerpt, recall, deletion);
        row.append(actions);
        if (existing.length) row.append(cardLinks(existing));
        return row;
      }),
    );
    for (const name of ["mint", "violet", "amber"] as const)
      highlight(`annotation-${name}`, ranges[name]);
  }
  async function load(quiet = false) {
    const request = ++loadGeneration;
    const generation = mutationGeneration;
    reload.disabled = true;
    if (!quiet) message("正在读取段落批注…");
    try {
      const data = await requestJSON<{ annotations: Annotation[]; cards?: AnnotationCard[] }>(
        `/api/annotations?documentId=${documentId}`,
        { signal },
      );
      if (
        signal.aborted ||
        request !== loadGeneration ||
        generation !== mutationGeneration
      )
        return;
      loaded = true;
      annotations = data.annotations;
      cards = data.cards ?? [];
      render();
      offerDrafts();
      reload.hidden = true;
      if (editing) {
        const latest = annotations.find((item) => item.id === editing?.id);
        if (latest) {
          const changed = latest.version !== editing.version && latest.body !== editing.body && latest.body !== body.value;
          const untouched = !changedWords();
          editing = latest;
          editingMissing = false;
          if (changed && untouched) { body.value = latest.body; message("另一台设备刚改过这条批注，已换成最新的文字。"); }
          else if (changed) showOther(latest);
          else message("已读取最新版本，当前输入已保留；检查后可重试保存。");
        } else {
          editingMissing = true;
          missing();
        }
      } else
        message(
          annotations.length
            ? `${annotations.length} 条批注 · 选中正文可继续记录。`
            : "选中正文，留下一条批注。只有你自己看得到。",
        );
      const hashId = /^#annotation-([a-f0-9]{32})$/.exec(location.hash)?.[1];
      const linked = hashId && document.getElementById(`annotation-${hashId}`);
      if (quiet) return;
      if (linked && !panel.open) linked.scrollIntoView({ block: "center" });
      else if (hashId && !linked) {
        message("链接指向的批注已经删除。正文没有变化，可以从目录或搜索找到原来的段落。", true);
        toast("链接指向的批注已经删除。");
        if (!panel.open) document.getElementById("annotations")?.scrollIntoView({ block: "start" });
      }
    } catch (error) {
      if (
        !signal.aborted &&
        request === loadGeneration &&
        generation === mutationGeneration
      ) {
        if (quiet) return;
        message("批注暂时无法读取。正文可继续阅读，编辑中的文字会保留。", true);
        reload.hidden = false;
      }
    } finally {
      if (request === loadGeneration) reload.disabled = busy;
    }
  }
  function selectionChanged() {
    if (busy || panel.open) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      if (document.activeElement !== capture) clearSelection();
      return;
    }
    const range = selection.getRangeAt(0);
    if ([range.startContainer, range.endContainer].some((value) =>
      (value instanceof Element ? value : value.parentElement)?.closest(".recall-widget,.explore-widget"),
    )) {
      clearSelection();
      return;
    }
    if (
      !article.contains(range.startContainer) ||
      !article.contains(range.endContainer)
    )
      return clearSelection();
    refreshProjection();
    const quote = createQuoteSelector(
      source,
      sourceOffset(article, range.startContainer, range.startOffset),
      sourceOffset(article, range.endContainer, range.endOffset),
    );
    if (!quote) {
      clearSelection();
      message("请选择 1–2000 字的正文。", true);
      return;
    }
    selected = quote;
    selectedRange = range.cloneRange();
    capture.disabled = false;
    capture.hidden = false;
    placeCapture();
  }
  form.addEventListener(
    "submit",
    async (event) => {
      event.preventDefault();
      if (busy || !activeQuote) return;
      if (Array.from(body.value).length > 8000) {
        message("批注最多 8000 字，当前文字尚未保存。", true);
        return;
      }
      setBusy(true);
      ++mutationGeneration;
      const previous = editingMissing ? undefined : editing, draft = draftName();
      try {
        const data = previous
          ? { version: previous.version, body: body.value, color: color.value }
          : {
              documentId,
              quote: activeQuote,
              body: body.value,
              color: color.value,
            };
        const annotation = await requestJSON<Annotation>(
          previous ? `/api/annotations/${previous.id}` : "/api/annotations",
          { ...jsonRequest(previous ? "PUT" : "POST", data), signal },
        );
        if (signal.aborted) return;
        ++mutationGeneration;
        clearTimeout(draftTimer); keepDraft(draft); offerDrafts();
        annotations = previous
          ? annotations.map((item) =>
              item.id === previous.id ? annotation : item,
            )
          : [...annotations, annotation];
        // Re-rendering replaces the original edit button. Restore its new counterpart.
        render();
        if (previous) {
          returnFocus = document.querySelector<HTMLElement>(
            `#annotation-${annotation.id} .annotation-edit`,
          ) || article;
        }
        closePanel(); offerDrafts();
        message("批注已存到你的账号。");
        toast("批注已保存，可在文末查看。");
        if (!loaded) void load();
      } catch (error) {
        if (!signal.aborted) report(error);
      } finally {
        setBusy(false);
      }
    },
    { signal },
  );
  // Do not collapse the highlighted range before its click can be handled.
  capture.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  capture.addEventListener(
    "click",
    () => {
      if (selected) begin(selected);
    },
    { signal },
  );
  document
    .getElementById("annotation-cancel")
    ?.addEventListener("click", cancel, { signal });
  panel.addEventListener("cancel", (event) => {
    event.preventDefault();
    cancel();
  }, { signal });
  document.addEventListener("selectionchange", selectionChanged, { signal });
  window.addEventListener("resize", placeCapture, { signal });
  window.addEventListener("scroll", placeCapture, { signal, passive: true });
  window.visualViewport?.addEventListener("resize", sizePanel, { signal });
  window.visualViewport?.addEventListener("scroll", sizePanel, { signal });
  reload.addEventListener(
    "click",
    () => {
      void load();
    },
    { signal },
  );
  // Another device has written, deleted or restored something, or the connection is back.
  window.addEventListener("asher:pulse", () => { if (!busy) void load(true); }, { signal });
  const cleanup = () => {
    storeDraft();
    controller.abort();
    savedNote.remove(); other.remove(); waiting.remove();
    if (panel.open) panel.close();
    quickNote.remove();
    clearHighlights();
    section.hidden = true;
    dispose = undefined;
  };
  document.addEventListener("astro:before-swap", cleanup, {
    once: true,
    signal,
  });
  document.addEventListener("auth:clear", cleanup, { once: true, signal });
  dispose = cleanup;
  selectionChanged();
  void load();
  return cleanup;
}
