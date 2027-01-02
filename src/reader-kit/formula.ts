import { announce, control, copyExact, make, takes, watchEdges } from './dom';
import { openViewer } from './viewer';

const SIZES = [1, 1.25, 1.5, 2, 2.5];
/** The formula by itself, as large as one likes. */
function enlarge(node: HTMLElement, title: string, from: HTMLElement, copy: () => void) {
  const body = make('div', 'viewer-formula prose'), inner = make('div');
  inner.append(...[...node.childNodes].map((one) => one.cloneNode(true)));
  body.append(inner); body.tabIndex = 0; body.setAttribute('role', 'region'); body.setAttribute('aria-label', title);
  let at = 1;
  const size = (to: number) => { at = to; body.style.setProperty('--formula-size', `${SIZES[at]}rem`); smaller.disabled = !at; larger.disabled = at === SIZES.length - 1; announce(`${SIZES[at] * 100}%`); };
  const smaller = control('A−', 'viewer-button', () => size(at - 1), '缩小公式'), larger = control('A＋', 'viewer-button', () => size(at + 1), '放大公式');
  openViewer({ kind: 'sheet', title, content: body, tools: [smaller, larger, takes(control('复制 TeX', 'viewer-button', copy))] }, from);
}

/** Reads the TeX before it is drawn, so that what is copied is what was written. */
export function rememberTeX(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('.math-display:not([data-tex])').forEach((node) => { node.dataset.tex = (node.textContent || '').trim(); });
}

export function enhanceFormulas(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('.math-display[data-tex]').forEach((node, index) => {
    if (node.dataset.ready) return;
    node.dataset.ready = 'true';
    const tex = node.dataset.tex || '';
    const failed = node.dataset.math !== 'ready';
    const row = make('span', 'formula-row');
    const source = make('code', 'formula-source', tex);
    source.hidden = true;
    // Outside the text that notes are anchored to.
    row.setAttribute('data-reader-tools', '');
    const show = control('查看 TeX', 'code-tool', () => {
      source.hidden = !source.hidden;
      show.textContent = source.hidden ? '查看 TeX' : '收起 TeX';
      show.setAttribute('aria-expanded', String(!source.hidden));
    });
    show.setAttribute('aria-expanded', 'false');
    const copy: HTMLButtonElement = takes(control('复制 TeX', 'code-tool', () => { if (!navigator.clipboard) source.hidden = false; void copyExact(tex, copy, source); }));
    if (failed) row.append(make('span', 'formula-note', '这条公式暂时没有排出来，上面是它的 TeX 原文。'), copy);
    const hint = make('span', 'formula-hint'), view = control('放大', 'code-tool', () => enlarge(node, `公式 ${index + 1}`, view, () => void copyExact(tex, copy, source)), '放大查看公式');
    hint.setAttribute('aria-hidden', 'true'); hint.hidden = view.hidden = true;
    if (!failed) row.append(hint, view, show, copy, source);
    node.after(row);
    watchEdges(node, node.firstElementChild || node, (now) => {
      hint.hidden = !now.overflows; hint.textContent = now.after ? '右侧还有内容 →' : '← 已到末尾';
      view.hidden = !now.overflows;
      if (now.overflows) { node.tabIndex = 0; node.setAttribute('role', 'region'); node.setAttribute('aria-label', '公式，可横向滚动'); }
      else { node.removeAttribute('tabindex'); node.removeAttribute('role'); node.removeAttribute('aria-label'); }
    });
  });
}
