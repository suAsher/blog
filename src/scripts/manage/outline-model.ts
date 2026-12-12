import { Lexer } from "marked";

export interface Section {
  id: number;
  level: number;
  title: string;
  start: number;
  parent?: Section;
  depth: number;
  children: Section[];
  // Exact source through the first child, or to the end of a leaf.
  text: string;
  // Blank lines separating the original child slots stay in those slots.
  separators: string[];
}

type Group = Pick<Section, "children" | "separators">;
type Move = { item: Section; to: number };

function boundaries(source: string) {
  const normalized = source.replace(/\r\n?/g, "\n");
  const headings: { title: string; level: number; start: number }[] = [];
  let offset = 0;
  // Only top-level block tokens can form document sections. Do not descend
  // into lists, block quotes or fenced examples. Nothing is rendered as HTML.
  for (const token of Lexer.lex(normalized)) {
    if (!normalized.startsWith(token.raw, offset))
      throw new Error("标题边界不明确，未改动原文。");
    if (token.type === "heading") {
      headings.push({ title: token.text, level: token.depth, start: offset });
    }
    offset += token.raw.length;
  }
  if (offset !== normalized.length)
    throw new Error("无法核对完整原文，请检查 Markdown 格式。");
  // Marked normalizes CRLF. Map its offsets back onto the original bytes.
  if (source.length !== normalized.length) {
    let extra = 0,
      next = source.indexOf("\r\n");
    for (const heading of headings) {
      while (next !== -1 && next < heading.start + extra) {
        extra++;
        next = source.indexOf("\r\n", next + 2);
      }
      heading.start += extra;
    }
  }
  return headings;
}

export class ArticleOutline {
  private root: Group = { children: [], separators: [] };
  private prefix: string;
  private history: Move[] = [];
  private future: Move[] = [];

  constructor(source: string) {
    const headings = boundaries(source);
    this.prefix = source.slice(0, headings[0]?.start ?? source.length);
    const stack: Section[] = [];
    for (const [id, heading] of headings.entries()) {
      while (stack.length && stack[stack.length - 1].level >= heading.level)
        stack.pop();
      const parent = stack.at(-1);
      const item: Section = {
        ...heading,
        id,
        parent,
        depth: stack.length,
        children: [],
        separators: [],
        text: source.slice(heading.start, headings[id + 1]?.start),
      };
      (parent ?? this.root).children.push(item);
      stack.push(item);
    }
    // A section's trailing line breaks belong to the last leaf of its subtree.
    // Extract them before recursing, keeping all interior whitespace intact.
    function separate(group: Group) {
      for (const item of group.children) {
        const end = lastSection(item);
        let split = end.text.length;
        while (split && /[\r\n]/.test(end.text[split - 1])) split--;
        group.separators.push(end.text.slice(split));
        end.text = end.text.slice(0, split);
        separate(item);
      }
    }
    separate(this.root);
  }

  get items() {
    const flat: Section[] = [];
    function visit(group: Group) {
      for (const node of group.children) {
        flat.push(node);
        visit(node);
      }
    }
    visit(this.root);
    return flat;
  }

  private siblings(item: Section) {
    return (item.parent ?? this.root).children;
  }

  adjacent(item: Section, step: number) {
    const siblings = this.siblings(item);
    const neighbor = siblings[siblings.indexOf(item) + step];
    return neighbor?.level === item.level ? neighbor : undefined;
  }

  target(item: Section, over: Section) {
    let candidate: Section | undefined = over;
    while (candidate && candidate.depth > item.depth)
      candidate = candidate.parent;
    if (
      !candidate ||
      candidate === item ||
      candidate.parent !== item.parent ||
      candidate.level !== item.level
    )
      return;
    return candidate;
  }

  edge(target: Section, after: boolean) {
    return after ? lastSection(target) : target;
  }

  private place({ item, to }: Move): Move {
    const siblings = this.siblings(item);
    const from = siblings.indexOf(item);
    siblings.splice(from, 1);
    siblings.splice(to, 0, item);
    return { item, to: from };
  }

  move(item: Section, over: Section, after: boolean) {
    const target = this.target(item, over);
    if (!target) return false;
    const siblings = this.siblings(item);
    const from = siblings.indexOf(item);
    const anchor = siblings.indexOf(target);
    const to = anchor + Number(after) - Number(from < anchor);
    if (from === to) return false;
    this.history.push(this.place({ item, to }));
    this.future.length = 0;
    return true;
  }

  get canUndo() {
    return this.history.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  undo(redo = false) {
    const move = (redo ? this.future : this.history).pop();
    if (!move) return;
    (redo ? this.history : this.future).push(this.place(move));
    return move.item;
  }

  result(selected?: Section) {
    let value = this.prefix;
    let caret = 0;
    function write(group: Group) {
      group.children.forEach((item, i) => {
        if (item === selected) caret = value.length;
        value += item.text;
        write(item);
        value += group.separators[i];
      });
    }
    write(this.root);
    const expected = this.items;
    const actual = boundaries(value);
    // An unfinished fence at EOF could swallow other sections after moving.
    // A Setext heading could also absorb a preceding paragraph. Fail closed.
    if (
      actual.length !== expected.length ||
      actual.some(
        (heading, i) =>
          heading.level !== expected[i].level ||
          heading.title !== expected[i].title,
      )
    ) {
      throw new Error("移动后标题边界会变化。请先检查代码围栏和标题前的空行。");
    }
    return { value, caret };
  }
}

function lastSection(item: Section) {
  while (item.children.length) item = item.children[item.children.length - 1];
  return item;
}
