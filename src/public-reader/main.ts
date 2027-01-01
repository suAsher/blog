/** Public article pages: the text is complete without this file. It only adds
 * ways to read what the server already sent. */
import '../reader-kit/kit.css';
import { control, edges, make } from '../reader-kit/dom';
import { wordWrap } from '../reader-kit/headline';
import { enhanceCode } from '../reader-kit/code';
import { enhanceImages } from '../reader-kit/image';
import { enhanceTables } from '../reader-kit/table';
import { initLook } from '../reader-kit/look';
import { initLeaving, initPanel, initSharing } from '../reader-kit/nav';
import { rememberArticle } from '../reader-kit/recent';
import { initRoute } from './route';
import { initContents, initStrip } from './toc';

const body = document.querySelector<HTMLElement>('.prose');
initContents();
initStrip();
rememberArticle();
initRoute();

/* The tag one came by stands with the first ones, and the others can be seen. */
const tags = document.querySelector<HTMLElement>('.p-foot .tags'), away = [...(tags?.querySelectorAll<HTMLElement>('li[hidden]') || [])];
if (tags && away.length) {
  let by = '';
  try { const from = new URL(document.referrer); if (from.origin === location.origin) by = from.searchParams.get('tag') || ''; } catch { /* Opened by itself. */ }
  const came = away.find((one) => one.textContent!.trim().toLowerCase() === by.toLowerCase()), rest = away.filter((one) => one !== came);
  if (came) { came.hidden = false; tags.prepend(came); }
  if (rest.length) { const more = make('li'); more.append(control(`还有 ${rest.length} 个`, 'tag', () => { rest.forEach((one) => { one.hidden = false; }); rest[0].querySelector('a')!.focus({ preventScroll: true }); more.remove(); })); tags.append(more); }
}

/* The chapters over the page, and the way out of a route. */
const tree = document.querySelector<HTMLElement>('.cat-tree');
function around() {
  const opener = document.querySelector<HTMLAnchorElement>('[data-catalog-panel]');
  if (tree && opener) initPanel(tree, opener);
  const pager = document.querySelector<HTMLElement>('.pager');
  if (pager) initSharing(pager);
}
around();
initLeaving(async (href) => {
  const response = await fetch(href);
  if (!response.ok) throw new Error(String(response.status));
  return new DOMParser().parseFromString(await response.text(), 'text/html');
}, around);

/** Long output shows its beginning, in a box that scrolls, and says how long it is. */
function limitOutput(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('.code-container.is-long').forEach((box) => {
    const pre = box.querySelector('pre'), lines = (pre?.textContent || '').trimEnd().split('\n').length;
    if (!pre) return;
    const label = `展开全部 ${lines} 行`;
    const more: HTMLButtonElement = control(label, 'code-more', () => {
      const whole = box.classList.toggle('is-whole');
      more.textContent = whole ? '收起' : label;
      more.setAttribute('aria-expanded', String(whole));
      if (!whole) box.scrollIntoView({ block: 'nearest' });
    });
    more.setAttribute('aria-expanded', 'false');
    box.append(more);
    // The shared tools stop the keyboard only where a line is too long.
    const reach = () => { if (!pre.hasAttribute('tabindex') && pre.scrollHeight > pre.clientHeight + 1) pre.tabIndex = 0; };
    new MutationObserver(reach).observe(pre, { attributes: true, attributeFilter: ['tabindex'] });
    reach();
  });
}

/** A table that does not fit keeps the column that names its rows. */
function keepNames(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('.table-wrap').forEach((area) => {
    const table = area.querySelector('table');
    if (!table || (table.rows[0]?.cells.length || 0) < 3) return;
    let width = 0;
    const settle = () => {
      if (area.clientWidth === width) return;
      width = area.clientWidth;
      area.classList.remove('pinned');
      area.classList.toggle('pinned', area.scrollWidth > area.clientWidth + 1);
    };
    settle();
    new ResizeObserver(settle).observe(area);
  });
}

/** Says on a box that scrolls sideways whether there is more on either side. */
function markEdges(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('.code-container > pre, .table-wrap').forEach((area) => {
    const mark = () => {
      const now = edges(area);
      area.classList.toggle('more-left', now.before);
      area.classList.toggle('more-right', now.after);
    };
    area.addEventListener('scroll', () => requestAnimationFrame(mark), { passive: true });
    // An observer of its own: the shared tools keep only one for each element.
    const watch = new ResizeObserver(mark);
    watch.observe(area);
    if (area.firstElementChild) watch.observe(area.firstElementChild);
  });
}

if (body && !body.dataset.kit) {
  body.dataset.kit = 'ready';
  /* Finding words: from the tools under the title, beside the contents, which
     stay in sight, and by a key. */
  const head = document.querySelector('.toc summary'), near = control('', 'toc-look', () => undefined, '本文查找');
  near.innerHTML = document.querySelector('[data-look] svg')?.outerHTML || '';
  near.title = '本文查找';
  // Where nothing of the text is shown there is nothing to look through.
  if (!body.querySelector(':scope > .gate.is-all')) {
    if (head && near.firstChild) head.after(near);
    const look = initLook(body, [...document.querySelectorAll<HTMLElement>('[data-look], .toc-look')]);
    addEventListener('asher:look', () => look());
  }
  // Headings end their lines between words, as the title does.
  body.querySelectorAll<HTMLElement>('h2, h3, h4').forEach((heading) => { if (!heading.firstElementChild) wordWrap(heading); });
  body.querySelectorAll<HTMLInputElement>('li > input').forEach((box) => box.setAttribute('aria-label', box.parentElement!.textContent!.trim()));
  // Every block that scrolls is a place of its own, so each has a name of its own.
  body.querySelectorAll('.code-container').forEach((box, index) => {
    box.querySelector('pre')?.setAttribute('aria-label', `${box.querySelector('.code-language')?.textContent || 'CODE'} 代码，第 ${index + 1} 段，可横向滚动`);
  });
  enhanceCode(body);
  limitOutput(body);
  enhanceTables(body);
  keepNames(body);
  body.querySelectorAll('.table-wrap').forEach((area, index) => area.setAttribute('aria-label', `第 ${index + 1} 张${area.getAttribute('aria-label') || '表格'}`));
  markEdges(body);
  enhanceImages(body);
  if (body.querySelector('code.language-mermaid')) void import('./diagram').then(({ enhanceDiagrams }) => enhanceDiagrams(body)).catch(() => undefined);
  if (body.querySelector('.math')) void Promise.all([import('../scripts/math'), import('../reader-kit/formula')])
    .then(([{ renderMath }, { rememberTeX, enhanceFormulas }]) => { rememberTeX(body); renderMath(body); enhanceFormulas(body); })
    .catch(() => undefined);
}
