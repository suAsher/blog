/** Small helpers shared by the reading components. Nothing here knows whether
 * the page is the private reader or a public article. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function control(label: string, className: string, action: () => void, name = label): HTMLButtonElement {
  const button = make('button', className, label);
  button.type = 'button';
  if (name !== label) button.setAttribute('aria-label', name);
  button.addEventListener('click', action);
  return button;
}

let live: HTMLElement | undefined;
/** Says one short thing politely. A later message replaces an earlier one. */
export function announce(message: string): void {
  // While a dialog is open, everything outside it is silent.
  const host = document.querySelector('dialog[open]') || document.body;
  if (live?.parentElement !== host) {
    live?.remove();
    live = make('div', 'reader-live');
    live.setAttribute('role', 'status');
    host.append(live);
  }
  live.textContent = '';
  const target = live;
  setTimeout(() => { target.textContent = message; }, 30);
}

/** A button that takes the text itself along. Without an account it is not shown,
 * and does nothing; links may always be copied. */
export const takes = <T extends HTMLElement>(button: T): T => { button.dataset.copies = ''; return button; };
const refused = (button: HTMLElement) => button.dataset.copies !== undefined && document.documentElement.hasAttribute('data-guest');

/** Copies the exact text, or selects it when the browser refuses. */
export async function copyExact(text: string, button: HTMLButtonElement, fallback: Element | Range): Promise<void> {
  if (refused(button)) return;
  const label = button.dataset.label ||= button.textContent || '';
  const name = button.dataset.name ||= button.getAttribute('aria-label') || label;
  const turn = String(Number(button.dataset.turn || 0) + 1);
  button.dataset.turn = turn;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = '已复制 ✓';
    button.setAttribute('aria-label', '已复制 ✓');
    announce('已复制');
    setTimeout(() => {
      if (button.dataset.turn !== turn) return;
      button.textContent = label;
      button.setAttribute('aria-label', name);
    }, 2000);
  } catch {
    const range = fallback instanceof Range ? fallback : document.createRange();
    if (fallback instanceof Element) range.selectNodeContents(fallback);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    announce('未能自动复制。原文已选中，请按 Ctrl 或 Cmd + C。');
    button.textContent = '请手动复制';
    setTimeout(() => { if (button.dataset.turn === turn) button.textContent = label; }, 4000);
  }
}

const watched = new WeakMap<Element, () => void>();
let sizes: ResizeObserver | undefined;
/** Runs now and again whenever an element changes size: rotation, zoom, fonts, side bars. */
export function onResize(element: Element, update: () => void): void {
  sizes ||= new ResizeObserver((entries) => {
    requestAnimationFrame(() => entries.forEach((entry) => watched.get(entry.target)?.()));
  });
  watched.set(element, update);
  sizes.observe(element);
}

export interface Edges { overflows: boolean; before: boolean; after: boolean }
export function edges(scroller: Element): Edges {
  const spare = scroller.scrollWidth - scroller.clientWidth;
  return { overflows: spare > 1, before: scroller.scrollLeft > 4, after: scroller.scrollLeft < spare - 4 };
}

/** Reports when an area starts or stops having more to its left or right. */
export function watchEdges(scroller: HTMLElement, content: Element, changed: (now: Edges) => void): () => void {
  let last = '';
  let queued = false;
  const update = () => {
    queued = false;
    const now = edges(scroller);
    const key = `${now.overflows}${now.before}${now.after}`;
    if (key === last) return;
    last = key;
    changed(now);
  };
  scroller.addEventListener('scroll', () => {
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }, { passive: true });
  onResize(scroller, update);
  if (content !== scroller) onResize(content, update);
  update();
  return () => { last = ''; update(); };
}

/** A button about to disappear hands its focus on instead of dropping it. */
export function hide(button: HTMLElement, hidden: boolean, next: HTMLElement): void {
  if (hidden && document.activeElement === button) next.focus({ preventScroll: true });
  button.hidden = hidden;
}

export const stickyTop = () => {
  const header = document.querySelector('.site-header');
  return header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
};

/** Remembers the line being read, or one element, and puts it back where it
 * stood after something covered the page: a rotated window has other lengths. */
export function holdPlace(element?: HTMLElement): () => void {
  const line = innerHeight * 0.4;
  const under = element || document.elementsFromPoint(innerWidth / 2, line).find((node) => node.closest('main') && node.getBoundingClientRect().height < innerHeight * 1.5) as HTMLElement | undefined;
  const y = scrollY;
  if (!under) return () => scrollTo({ top: y, behavior: 'instant' });
  const box = under.getBoundingClientRect(), wide = innerWidth;
  const inside = element ? 0 : (line - box.top) / (box.height || 1), at = element ? box.top / innerHeight : 0.4;
  return () => {
    if (innerWidth === wide || !under.isConnected) { scrollTo({ top: y, behavior: 'instant' }); return; }
    const now = under.getBoundingClientRect();
    const want = element ? Math.max(stickyTop() + 24, Math.min(at, 0.6) * innerHeight) : at * innerHeight;
    scrollBy({ top: now.top + inside * now.height - want, behavior: 'instant' });
  };
}

/** A temporary entry of the history that closes something. Leaving it must not
 * bring back the distance the page was scrolled before the window turned. */
export function overlayEntry(mark: string, element?: HTMLElement): () => void {
  const back = holdPlace(element), way = history.scrollRestoration;
  history.scrollRestoration = 'manual';
  history.pushState({ ...history.state, [mark]: true }, '');
  return () => {
    const settle = () => { back(); history.scrollRestoration = way; };
    if (history.state?.[mark]) { addEventListener('popstate', () => requestAnimationFrame(settle), { once: true }); history.back(); }
    else requestAnimationFrame(settle);
  };
}
