import { control, copyExact, make, watchEdges } from './dom';

/** Reads the TeX before it is drawn, so that what is copied is what was written. */
export function rememberTeX(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('.math-display:not([data-tex])').forEach((node) => { node.dataset.tex = (node.textContent || '').trim(); });
}

export function enhanceFormulas(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('.math-display[data-tex]').forEach((node) => {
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
    const copy: HTMLButtonElement = control('复制 TeX', 'code-tool', () => { if (!navigator.clipboard) source.hidden = false; void copyExact(tex, copy, source); });
    if (failed) row.append(make('span', 'formula-note', '这条公式暂时没有排出来，上面是它的 TeX 原文。'), copy);
    else row.append(show, copy, source);
    node.after(row);
    watchEdges(node, node.firstElementChild || node, (now) => {
      if (now.overflows) { node.tabIndex = 0; node.setAttribute('role', 'region'); node.setAttribute('aria-label', '公式，可横向滚动'); }
      else { node.removeAttribute('tabindex'); node.removeAttribute('role'); node.removeAttribute('aria-label'); }
    });
  });
}
