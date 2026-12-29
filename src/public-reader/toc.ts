import { followContents } from '../reader-kit/contents';

/** The contents beside the text. Where there is no room for them, feel/reading.ts
 * shows the same list as a sheet. The server has sent every link. */
export function initContents() {
  const toc = document.querySelector<HTMLElement>('.toc');
  if (!toc) return;
  const here = toc.querySelector('.at'), rows = [...toc.querySelectorAll('li')];
  const main = (index: number) => rows.slice(0, index + 1).findLastIndex((row) => !row.matches('.is-sub'));
  const parts = [...document.querySelectorAll<SVGAElement>('.s-a')];
  /** Smaller headings are listed only under the part that is being read. */
  const tell = () => {
    const link = toc.querySelector<HTMLAnchorElement>('a[aria-current]'), at = link ? rows.indexOf(link.closest('li')!) : -1, part = main(at);
    if (here) here.textContent = link?.textContent || '';
    rows.forEach((row, index) => row.classList.toggle('is-open', at >= 0 && main(index) === part));
    const top = rows[part]?.querySelector('a')?.getAttribute('href');
    parts.forEach((one) => { if (top && one.getAttribute('href') === top) one.setAttribute('aria-current', 'true'); else one.removeAttribute('aria-current'); });
    if (!link?.offsetHeight) return;
    const list = toc.getBoundingClientRect(), row = link.getBoundingClientRect();
    if (row.top < list.top + 30 || row.bottom > list.bottom - 30) toc.scrollTop += row.top - list.top - list.height / 3;
  };
  new MutationObserver(tell).observe(toc, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
  followContents([toc]);
  tell();
}

/** The drawing of the whole article names the part that is pointed at. */
export function initStrip() {
  const say = document.querySelector<HTMLElement>('.cut-t'), usual = say?.textContent || '';
  if (!say) return;
  document.querySelectorAll<SVGAElement>('.s-a').forEach((part) => {
    const name = () => { say.textContent = part.dataset.title || usual; }, back = () => { say.textContent = usual; };
    part.addEventListener('pointerenter', name);
    part.addEventListener('focus', name);
    part.addEventListener('pointerleave', back);
    part.addEventListener('blur', back);
  });
}
