/** `mark` is the part of a changed line that differs from its counterpart. */
export type DiffLine =
  | { kind: "same" | "added" | "removed"; text: string; mark?: [number, number] }
  | { kind: "gap"; text: string; count: number; next: number };

const CONTEXT = 3;
const MAX_EDITS = 1500;
const MAX_ROWS = 800;
const MAX_LINE = 2000;

type Edit = { kind: "same" | "added" | "removed"; text: string; line: number };

/** Myers' shortest edit script. Work grows with the number of edits, not with the
 * length of the document. A wholesale rewrite is reported as one replacement. */
function edits(left: string[], right: string[]): Edit[] {
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < left.length - prefix &&
    suffix < right.length - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  )
    suffix++;
  const a = left.slice(prefix, left.length - suffix);
  const b = right.slice(prefix, right.length - suffix);
  const middle = script(a, b) ?? [
    ...a.map((text, i): Edit => ({ kind: "removed", text, line: i })),
    ...b.map((text, i): Edit => ({ kind: "added", text, line: i })),
  ];
  return [
    ...left.slice(0, prefix).map((text, i): Edit => ({ kind: "same", text, line: i })),
    ...middle.map((edit) => ({ ...edit, line: edit.line + prefix })),
    ...right
      .slice(right.length - suffix)
      .map((text, i): Edit => ({ kind: "same", text, line: right.length - suffix + i })),
  ];
}

function script(a: string[], b: string[]): Edit[] | null {
  const limit = Math.min(a.length + b.length, MAX_EDITS);
  const offset = limit + 1;
  const reach = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  const down = (d: number, k: number, at: (k: number) => number) =>
    k === -d || (k !== d && at(k - 1) < at(k + 1));
  let found = -1;
  for (let d = 0; d <= limit && found < 0; d++) {
    // Only diagonals -d…d can have changed, which keeps the history quadratic in d.
    trace.push(reach.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const at = (diagonal: number) => reach[offset + diagonal];
      let x = down(d, k, at) ? at(k + 1) : at(k - 1) + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      reach[offset + k] = x;
      if (x >= a.length && x - k >= b.length) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  const result: Edit[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = found; d >= 0; d--) {
    const row = trace[d];
    const at = (diagonal: number) => row[diagonal + d + 1];
    const k = x - y;
    const fromAbove = down(d, k, at);
    const previousK = fromAbove ? k + 1 : k - 1;
    const previousX = d === 0 ? 0 : at(previousK);
    const previousY = d === 0 ? 0 : previousX - previousK;
    while (x > previousX && y > previousY && x > 0 && y > 0) {
      x--;
      y--;
      result.push({ kind: "same", text: b[y], line: y });
    }
    if (d === 0) break;
    if (fromAbove) result.push({ kind: "added", text: b[--y], line: y });
    else result.push({ kind: "removed", text: a[--x], line: x });
  }
  return result.reverse();
}

const lowSurrogate = (text: string, at: number) => /[\udc00-\udfff]/.test(text[at] || "");

/** Characters that differ between a removed line and the line replacing it. */
function changedPart(before: string, after: string): [[number, number], [number, number]] {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  if (start && lowSurrogate(before, start)) start--;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (end && lowSurrogate(before, before.length - end)) end--;
  return [
    [start, before.length - end],
    [start, after.length - end],
  ];
}

/** A long paragraph is shown around its change instead of from its beginning. */
function clip(text: string, mark?: [number, number]): { text: string; mark?: [number, number]; cut: boolean } {
  if (text.length <= MAX_LINE) return { text, mark, cut: false };
  const room = MAX_LINE - 2; // Leave space for the ellipses.
  const from = Math.max(0, Math.min((mark?.[0] ?? 0) - 200, text.length - room));
  const lead = from > 0 ? "…" : "";
  const shift = lead.length - from;
  const to = from + room;
  return {
    text: lead + text.slice(from, to) + (to < text.length ? "…" : ""),
    mark: mark && [mark[0] + shift, Math.min(mark[1], to) + shift],
    // Only a change reaching past the window hides something the reader must check.
    cut: Boolean(mark && mark[1] > to),
  };
}

/** Every change with nearby context. Unchanged stretches fold into one row. */
export function diffLines(before: string, after: string) {
  const all = edits(before.split("\n"), after.split("\n"));
  const keep = new Uint8Array(all.length);
  let added = 0, removed = 0, changes = 0;
  all.forEach((edit, i) => {
    if (edit.kind === "same") return;
    if (edit.kind === "added") added++;
    else removed++;
    if (i === 0 || all[i - 1].kind === "same") changes++;
    keep.fill(1, Math.max(0, i - CONTEXT), Math.min(all.length, i + CONTEXT + 1));
  });
  const lines: DiffLine[] = [];
  let hidden = false;
  let shown = 0;
  for (let i = 0; i < all.length; ) {
    if (!keep[i]) {
      let end = i;
      while (end < all.length && !keep[end]) end++;
      // Folding a single line would take as much room as showing it.
      if (end - i > 1) lines.push({ kind: "gap", text: "", count: end - i, next: end < all.length ? all[end].line + 1 : 0 });
      else lines.push({ kind: "same", text: clip(all[i].text).text });
      i = end;
      continue;
    }
    if (all[i].kind === "same") {
      lines.push({ kind: "same", text: clip(all[i].text).text });
      i++;
      continue;
    }
    let end = i;
    while (end < all.length && all[end].kind !== "same") end++;
    const block = all.slice(i, end);
    const olds = block.filter((edit) => edit.kind === "removed");
    const news = block.filter((edit) => edit.kind === "added");
    const marks = new Map<Edit, [number, number]>();
    if (olds.length === news.length)
      olds.forEach((old, n) => {
        const [left, right] = changedPart(old.text, news[n].text);
        // Pointing at a change only helps when most of the line stayed the same.
        const shared = left[0] + old.text.length - left[1];
        if (shared * 3 >= Math.min(old.text.length, news[n].text.length) && shared) marks.set(old, left).set(news[n], right);
      });
    for (const edit of [...olds, ...news]) {
      const { text, mark, cut } = clip(edit.text, marks.get(edit));
      hidden ||= cut || (!mark && edit.text.length > MAX_LINE);
      lines.push({ kind: edit.kind, text, ...(mark && mark[1] > mark[0] ? { mark } : {}) });
      shown++;
    }
    i = end;
  }
  const visible = lines.slice(0, MAX_ROWS);
  const listed = visible.filter((line) => line.kind === "added" || line.kind === "removed").length;
  return { lines: visible, changes, added, removed, unlisted: shown - listed, truncated: hidden || listed < shown };
}
