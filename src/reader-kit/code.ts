import { announce, control, copyExact, hide, make, onResize, stickyTop, watchEdges } from './dom';
import { openViewer } from './viewer';

/** Logs, output and drawings keep their columns; folding them is a choice with a warning. */
const ALIGNED = /^(?:text|txt|plaintext|log|console|output|diff|ascii|)$/i;

/** The first character of every written line, for finding lines on screen. */
function lineStarts(code: Element): { node: Text; offset: number }[] {
  const starts: { node: Text; offset: number }[] = [];
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let fresh = true;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let offset = 0; offset < node.data.length; offset++) {
      if (fresh) { starts.push({ node, offset }); fresh = false; }
      if (node.data[offset] === '\n') fresh = true;
    }
  }
  return starts;
}
function topOf({ node, offset }: { node: Text; offset: number }): DOMRect {
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return range.getClientRects()[0] || range.getBoundingClientRect();
}
/** Keeps the line at the top of the screen where it is while the block changes shape. */
function holdPlace(code: Element, change: () => void) {
  const edge = stickyTop() + 44;
  const box = code.getBoundingClientRect();
  if (box.top >= edge || box.bottom <= edge) { change(); return; }
  const starts = lineStarts(code);
  let low = 0, high = starts.length - 1;
  while (low < high) { const middle = (low + high) >> 1; if (topOf(starts[middle]).bottom > edge) high = middle; else low = middle + 1; }
  if (!starts[low]) { change(); return; }
  const before = topOf(starts[low]).top;
  change();
  scrollBy({ top: topOf(starts[low]).top - before, behavior: 'instant' });
}

/** Arrows beside continued rows. They are drawn, not written: copying never meets them. */
function markFolds(pre: HTMLElement, code: Element) {
  pre.querySelector('.code-folds')?.remove();
  if (!pre.closest('.is-folded')) return;
  const starts = lineStarts(code);
  if (!starts.length || starts.length > 2000) return;
  const origin = pre.getBoundingClientRect().top - pre.scrollTop + pre.clientTop;
  const height = parseFloat(getComputedStyle(code).lineHeight) || 24;
  const layer = make('span', 'code-folds');
  layer.setAttribute('aria-hidden', 'true');
  const end = code.getBoundingClientRect().bottom;
  starts.forEach((start, index) => {
    const top = topOf(start).top, next = starts[index + 1] ? topOf(starts[index + 1]).top : end;
    for (let row = 1; row < Math.round((next - top) / height); row++) {
      const mark = make('i');
      mark.style.top = `${top + row * height - origin}px`;
      layer.append(mark);
    }
  });
  pre.append(layer);
}

function sheet(container: HTMLElement, code: Element, title: string, from: HTMLElement, source: string) {
  const pre = make('pre');
  const copyCode = code.cloneNode(true) as HTMLElement;
  copyCode.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  pre.append(copyCode);
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', title);
  const body = make('div', 'viewer-code prose');
  body.append(pre);
  body.classList.toggle('is-folded', container.classList.contains('is-folded'));
  const fold = control('折行', 'viewer-button', () => {
    fold.setAttribute('aria-pressed', String(body.classList.toggle('is-folded')));
    markFolds(pre, copyCode);
  });
  fold.setAttribute('aria-pressed', String(body.classList.contains('is-folded')));
  const start = control('返回行首', 'viewer-button', () => { pre.scrollLeft = 0; });
  const copy: HTMLButtonElement = control('复制代码', 'viewer-button', () => void copyExact(source, copy, copyCode));
  watchEdges(pre, copyCode, (now) => hide(start, !now.before, copy));
  openViewer({ kind: 'sheet', title, content: body, tools: [start, fold, copy] }, from);
  markFolds(pre, copyCode);
}

/** Wraps one block with its bar. The public pages already carry the wrapper, so
 * the bar takes no new room when this runs. */
export function enhanceCode(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('pre').forEach((pre) => {
    const code = pre.querySelector('code');
    if (!code || pre.closest('.content-widget, .diagram-figure, .viewer') || code.matches('.language-mermaid, .language-chart')) return;
    let container = pre.closest<HTMLElement>('.code-container');
    if (container?.dataset.ready) return;
    const language = pre.dataset.language || /(?:^|\s)language-([^\s]+)/.exec(code.className)?.[1] || '';
    if (!container) {
      container = make('div', 'code-container');
      const bar = make('div', 'code-bar');
      bar.append(make('span', 'code-language', language.toUpperCase() || 'CODE'));
      pre.before(container);
      // After the code, as it always was here: saved annotations rely on the order of the text.
      container.append(pre, bar);
    }
    const box = container;
    box.dataset.ready = 'true';
    const bar = box.querySelector<HTMLElement>('.code-bar')!;
    const label = bar.querySelector<HTMLElement>('.code-language');
    const source = code.textContent || '';
    const lines = source.replace(/\n$/, '').split('\n').length;
    if (label && lines > 2) label.dataset.lines = `${lines} 行`;
    const short = lines <= 2;
    const aligned = ALIGNED.test(language);
    const title = () => `${label?.textContent || 'CODE'} · ${lines} 行`;
    const hint = make('span', 'code-hint');
    hint.setAttribute('aria-hidden', 'true');
    const start = control('返回行首', 'code-tool code-start', () => { pre.scrollLeft = 0; announce('已回到行首'); });
    const fold = control('折行', 'code-tool code-fold', () => {
      let folded = false;
      holdPlace(code, () => { folded = box.classList.toggle('is-folded'); if (folded) pre.scrollLeft = 0; });
      fold.setAttribute('aria-pressed', String(folded));
      markFolds(pre, code);
      refresh();
      announce(folded ? `已折行，只改变显示，复制的仍是原文。${aligned ? '字符的对齐可能被打乱，再按一次恢复。' : ''}` : '已恢复原始排版');
    });
    fold.setAttribute('aria-pressed', 'false');
    fold.title = aligned ? '只改变显示。对齐的内容折行后可能错位' : '只改变显示，复制的仍是原文';
    const view = control('放大', 'code-tool code-view', () => sheet(box, code, title(), view, source), '放大查看代码');
    const copy: HTMLButtonElement = control('复制代码', 'code-tool code-copy', () => void copyExact(source, copy, code));
    start.hidden = fold.hidden = view.hidden = true;
    bar.append(hint, start, fold, view, copy);
    pre.setAttribute('role', 'region');
    if (!pre.hasAttribute('aria-label')) pre.setAttribute('aria-label', `${label?.textContent || 'CODE'} 代码，可横向滚动`);
    // Measured from the text itself, so the answer does not depend on the layout it chooses.
    const natural = () => { const range = document.createRange(); range.selectNodeContents(code); return range.getBoundingClientRect().width; };
    const settle = (now: { overflows: boolean; before: boolean; after: boolean }) => {
      const folded = box.classList.contains('is-folded');
      hint.dataset.text = now.after && !now.before ? '右侧还有内容 →' : '';
      hide(start, !now.before, copy);
      hide(fold, !now.overflows && !folded, copy);
      const tall = pre.offsetHeight > innerHeight * 0.85;
      box.classList.toggle('is-tall', tall);
      hide(view, !(now.overflows || tall), copy);
      if (short) box.classList.toggle('is-short', !folded && natural() + 150 <= box.clientWidth);
      // A stop for the keyboard only where there is something to scroll.
      if (now.overflows) pre.tabIndex = 0; else pre.removeAttribute('tabindex');
    };
    const refresh = watchEdges(pre, code, settle);
    let width = 0;
    onResize(box, () => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      markFolds(pre, code);
      refresh();
    });
  });
}
