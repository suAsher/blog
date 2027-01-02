import { announce, control, copyExact, hide, make, onResize, stickyTop, takes, watchEdges } from './dom';
import { openLines, pickLines, remember, type Lines, type Picker } from './lines';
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

/** The number of each written line, drawn beside it: copying never meets them. */
function markLines(pre: HTMLElement, code: Element, on: boolean) {
  pre.querySelector('.code-numbers')?.remove();
  const starts = lineStarts(code);
  pre.classList.toggle('has-numbers', on && starts.length > 0 && starts.length <= 2000);
  if (!pre.classList.contains('has-numbers')) return;
  const origin = pre.getBoundingClientRect().top - pre.scrollTop + pre.clientTop, layer = make('span', 'code-numbers');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.height = `${code.getBoundingClientRect().height}px`;
  starts.forEach((start, index) => { const mark = make('i', '', String(index + 1)); const row = topOf(start); mark.style.top = `${row.top + row.height / 2 - origin}px`; layer.append(mark); });
  pre.append(layer);
}

/** Where an article stands for others: without the route or anything of the reader's own. */
const address = () => document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href || location.origin + location.pathname;
const topsOf = (code: Element) => () => lineStarts(code).map(topOf);

const SIZE = 'asher-code-size-v1', SIZES = [12, 13, 14, 16, 18, 21, 24];
/** Which line stands at a height of the window. */
function lineAt(code: Element, edge: number): number {
  const starts = lineStarts(code);
  let low = 0, high = Math.max(0, starts.length - 1);
  while (low < high) { const middle = (low + high) >> 1; if (topOf(starts[middle]).bottom > edge + 2) high = middle; else low = middle + 1; }
  return low;
}
const topLine = (code: Element, index: number) => { const start = lineStarts(code)[index]; return start ? topOf(start).top : code.getBoundingClientRect().top; };
/** Where the text begins under the bar that stays on the page. */
const underBar = () => { const bar = document.querySelector('.site-header'); return bar && /sticky|fixed/.test(getComputedStyle(bar).position) ? Math.max(0, bar.getBoundingClientRect().bottom) : 0; };

/** The sentence that leads to a block often says what it is for, or what it leaves out. */
function saidBefore(container: HTMLElement): string {
  let one = container.previousElementSibling;
  while (one?.matches('.passage-anchor, [data-reader-tools]')) one = one.previousElementSibling;
  return one?.matches('p, h3, h4') ? one.textContent!.replace(/\s+/g, ' ').trim() : '';
}

function sheet(container: HTMLElement, code: Element, title: string, from: HTMLElement, source: string, number: number, onPage?: Picker) {
  const pre = make('pre');
  // The same lines, as far to the right, as on the page.
  const inPage = container.querySelector('pre')!, at = lineAt(code, Math.max(underBar() + 8, inPage.getBoundingClientRect().top)), aside = inPage.scrollLeft;
  const copyCode = code.cloneNode(true) as HTMLElement;
  copyCode.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  pre.append(copyCode);
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', title);
  const body = make('div', 'viewer-code prose');
  body.append(pre);
  body.classList.toggle('is-folded', container.classList.contains('is-folded'));
  let right = 0;
  const fold = control('折行', 'viewer-button', () => {
    const line = lineAt(copyCode, pre.getBoundingClientRect().top + 18), left = pre.scrollLeft;
    const folded = body.classList.toggle('is-folded');
    fold.setAttribute('aria-pressed', String(folded));
    if (folded) right = left;
    pre.scrollLeft = folded ? 0 : right;
    redraw(); pre.scrollTop += topLine(copyCode, line) - pre.getBoundingClientRect().top - 18;
  });
  fold.setAttribute('aria-pressed', String(body.classList.contains('is-folded')));
  const start = control('返回行首', 'viewer-button', () => { pre.scrollLeft = 0; });
  const copy: HTMLButtonElement = takes(control('复制代码', 'viewer-button', () => void copyExact(source, copy, copyCode)));
  let numbered = true, size = 14, picker: Picker | undefined;
  try { size = SIZES.find((one) => String(one) === localStorage.getItem(SIZE)) || 14; } catch { /* The usual size. */ }
  const redraw = () => { markFolds(pre, copyCode); markLines(pre, copyCode, numbered || Boolean(picker?.on())); picker?.redraw(); };
  const resize = (by: number) => {
    const line = lineAt(copyCode, pre.getBoundingClientRect().top + 18);
    size = SIZES[Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(size) + by))];
    apply(); redraw();
    pre.scrollTop += topLine(copyCode, line) - pre.getBoundingClientRect().top - 18;
    try { localStorage.setItem(SIZE, String(size)); } catch { /* It holds for this block. */ }
    announce(`字号 ${size}`);
  };
  const apply = () => { pre.style.setProperty('--code-size', `${size / 16}rem`); smaller.disabled = size === SIZES[0]; larger.disabled = size === SIZES[SIZES.length - 1]; };
  const smaller = control('A−', 'viewer-button', () => resize(-1), '缩小字号'), larger = control('A＋', 'viewer-button', () => resize(1), '放大字号');
  const numbers = control('行号', 'viewer-button', () => { numbered = !numbered; numbers.setAttribute('aria-pressed', String(numbered)); redraw(); });
  numbers.setAttribute('aria-pressed', 'true');
  apply();
  watchEdges(pre, copyCode, (now) => hide(start, !now.before, copy));
  const pick = control('选行', 'viewer-button', () => picker!.start()), tools = [start, numbers, smaller, larger, fold, pick, copy];
  pick.dataset.lines = '';
  openViewer({ kind: 'sheet', title, content: body, tools, said: saidBefore(container), closing: () => {
    const chosen = picker?.lines();
    if (chosen && onPage) queueMicrotask(() => onPage.start(chosen));
    // Back on the page, the line that was read last stands under the bar.
    const line = lineAt(copyCode, pre.getBoundingClientRect().top + 18), left = pre.scrollLeft;
    if (line === at) return;
    return () => {
      inPage.scrollLeft = left;
      const inside = inPage.scrollHeight > inPage.clientHeight + 1;
      if (inside) inPage.scrollTop += topLine(code, line) - inPage.getBoundingClientRect().top - 12;
      const top = topLine(code, line), edge = underBar() + 24;
      if (top < edge || top > innerHeight - 80) scrollBy({ top: top - edge, behavior: 'instant' });
    };
  } }, from);
  picker = pickLines({ pre, code: copyCode, source, number, bar: pick.parentElement!, tools: () => tools, tool: 'viewer-button', tops: topsOf(copyCode), address,
    numbers: (on) => { markLines(pre, copyCode, on || numbered); } });
  redraw();
  const chosen: Lines | undefined = onPage?.lines();
  if (chosen) picker.start(chosen);
  if (at > 0) pre.scrollTop += topLine(copyCode, at) - pre.getBoundingClientRect().top - 18;
  pre.scrollLeft = aside;
}

/** Wraps one block with its bar. The public pages already carry the wrapper, so
 * the bar takes no new room when this runs. */
export function enhanceCode(root: ParentNode): void {
  let number = 0;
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
    const box = container, mine = ++number;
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
    let right = 0;
    const fold = control('折行', 'code-tool code-fold', () => {
      let folded = false;
      const left = pre.scrollLeft;
      holdPlace(code, () => { folded = box.classList.toggle('is-folded'); if (folded) right = left; pre.scrollLeft = folded ? 0 : right; });
      fold.setAttribute('aria-pressed', String(folded));
      markFolds(pre, code);
      picker.redraw();
      refresh();
      announce(folded ? `已折行，只改变显示，复制的仍是原文。${aligned ? '字符的对齐可能被打乱，再按一次恢复。' : ''}` : '已恢复原始排版');
    });
    fold.setAttribute('aria-pressed', 'false');
    fold.title = aligned ? '只改变显示。对齐的内容折行后可能错位' : '只改变显示，复制的仍是原文';
    const view = control('放大', 'code-tool code-view', () => sheet(box, code, title(), view, source, mine, picker), '放大查看代码');
    const copy: HTMLButtonElement = takes(control('复制代码', 'code-tool code-copy', () => void copyExact(source, copy, code)));
    const pick = control('选行', 'code-tool code-pick', () => picker.start(), '选行，可以复制或分享');
    pick.dataset.lines = '';
    pick.hidden = short;
    start.hidden = fold.hidden = view.hidden = true;
    bar.append(hint, start, fold, view, pick, copy);
    const picker = pickLines({ pre, code, source, number: mine, bar, larger: () => view.click(), tools: () => [hint, start, fold, view, pick, copy, ...(label ? [label] : [])], tool: 'code-tool', tops: topsOf(code), address,
      numbers: (on) => { markFolds(pre, code); markLines(pre, code, on); } });
    remember(mine, source, pre, picker, topsOf(code));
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
      picker.redraw();
      refresh();
    });
  });
  openLines();
}
if (typeof document !== 'undefined') addEventListener('hashchange', () => openLines());
