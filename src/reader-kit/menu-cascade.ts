import { all, fill, lit, parts, textOf, walk } from './cascade';

/** The menu 主题 of both sites unfolds sideways: the names, the sections of one, its articles.
 * The names are links; on a small window, and without this, they open the page. */
export function initCascade(nav: HTMLElement, tree: string) {
  const wide = matchMedia('(min-width: 861px)'), load = parts((key) => textOf(`${tree}${key}/`));
  let turn = 0;
  const show = async (link: HTMLElement) => {
    const place = link.closest('.menu-cascade')!.querySelector<HTMLElement>('.cs-part')!, mine = ++turn;
    if (!wide.matches || place.dataset.of === link.dataset.name) return;
    let html: string;
    try { html = await load(link.dataset.name!); } catch { return; }
    if (mine !== turn || !place.isConnected) return;
    place.dataset.of = link.dataset.name;
    for (const other of all('a[data-name]', link.closest('ul')!)) { const on = other === link; other.classList.toggle('is-on', on); other.setAttribute('aria-expanded', String(on)); }
    fill(place, html);
    link.closest<HTMLElement>('.cs-names')!.dataset.tone = place.querySelector<HTMLElement>('.cs')?.dataset.tone || 'gray';
    lit(link);
  };
  const rest = walk(nav, (key) => { if (key === 'ArrowLeft') nav.querySelector<HTMLElement>('a[data-name].is-on')?.focus(); });
  nav.addEventListener('toggle', (event) => {
    const item = event.target as HTMLDetailsElement, names = item.querySelector<HTMLElement>('.cs-names');
    if (!item.open || !names || !wide.matches) return;
    const links = all('a[data-name]', names);
    // It opens where the reader is: at the chapter of the page, or of the article.
    const known = names.closest<HTMLElement>('.menu-cascade')!.dataset.here, crumbs = [...document.querySelectorAll('.crumbs a')].map((link) => link.getAttribute('href'));
    const here = names.querySelector<HTMLElement>('.is-on') || links.find((link) => link.dataset.name === known || link.getAttribute('href') === location.pathname + location.search || crumbs.includes(link.getAttribute('href'))) || links[0];
    if (!here) return;
    if (!here.classList.contains('is-on')) names.scrollTop = (here.parentElement as HTMLElement).offsetTop - names.clientHeight / 3;
    void show(here);
  }, true);
  nav.addEventListener('pointerover', (event) => {
    const link = (event.target as Element).closest<HTMLElement>('a[data-name]');
    if (link) rest(event, () => void show(link));
  });
  nav.addEventListener('focusin', (event) => { const link = (event.target as Element).closest<HTMLElement>('a[data-name]'); if (link?.matches(':focus-visible')) void show(link); });
  nav.addEventListener('keydown', (event) => {
    const link = (event.target as Element).closest<HTMLElement>('a[data-name]');
    if (!link || !/^Arrow/.test(event.key) || !wide.matches) return;
    event.preventDefault();
    const links = all('a[data-name]', link.closest('ul')!), step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step) links[links.indexOf(link) + step]?.focus();
    else if (event.key === 'ArrowRight') link.closest('.menu-cascade')!.querySelector<HTMLElement>('a[data-s].is-on')?.focus();
  });
}
