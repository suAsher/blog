import { make } from './dom';

/** The sections of a chapter, and beside the one that is pointed at, its
 * articles. The bar of the public site and the menu of the signed-in one unfold
 * the same way; what opens and closes them is their own affair. */
export const all = <T extends HTMLElement>(what: string, within: ParentNode) => [...within.querySelectorAll<T>(what)];

/** Slides the light under a list to one of its links. */
export function lit(link: HTMLElement, now = false) {
  const list = link.closest('ul')!;
  let mark = list.querySelector<HTMLElement>(':scope > .cs-lens');
  if (!mark) { mark = make('li', 'cs-lens'); mark.setAttribute('aria-hidden', 'true'); list.prepend(mark); now = true; }
  if (now) mark.style.transition = 'none';
  mark.style.height = `${link.offsetHeight}px`; mark.style.transform = `translateY(${(link.parentElement as HTMLElement).offsetTop}px)`;
  if (now) { void mark.offsetWidth; mark.style.transition = ''; }
}

const point = (link: HTMLElement, now = false) => {
  const list = link.closest<HTMLElement>('.cs-secs')!, side = list.parentElement!.querySelector<HTMLElement>('.cs-side')!;
  for (const other of all('a[data-s]', list)) { const on = other === link; other.classList.toggle('is-on', on); other.setAttribute('aria-expanded', String(on)); }
  for (const texts of all('.cs-texts', side)) texts.classList.toggle('is-on', texts.dataset.of === link.dataset.s);
  lit(link, now);
  side.scrollTop = 0;
};

/** Fills a place with the chapter the service rendered. */
export function fill(place: HTMLElement, html: string) {
  place.innerHTML = html; // from this site's own directory, escaped by its templates
  const list = place.querySelector<HTMLElement>('.cs-secs');
  if (!list) return;
  // The column of the articles stands beside the list, not inside the part of it that scrolls.
  const side = make('div', 'cs-side'); list.after(side);
  side.append(...all('.cs-texts', list));
  // It begins at the section of the page: the one it shows, or the one the open article stands in.
  const within = all('.cs-texts a', side).find((link) => link.getAttribute('href') === location.pathname)?.closest<HTMLElement>('.cs-texts')?.dataset.of;
  const links = all('a[data-s]', list), here = links.find((link) => link.dataset.s === within || location.pathname + location.hash === link.getAttribute('href')) || links[0];
  if (!here) return;
  point(here, true);
  list.scrollTop = (here.parentElement as HTMLElement).offsetTop - list.clientHeight / 3;
}

/** Lets mouse and keyboard walk through `layer`. `leave` is asked when the keys
 * go beyond the first column, upwards or to the left. */
export function walk(layer: HTMLElement, leave: (key: string) => void) {
  // On its way to the next column the mouse crosses other rows. While it goes
  // sideways they wait; only one it comes to rest on is meant.
  let x = 0, y = 0, sideways = false, timer = 0;
  layer.addEventListener('pointermove', (event) => {
    if (Math.hypot(event.clientX - x, event.clientY - y) < 4) return;
    sideways = event.clientX - x > Math.abs(event.clientY - y) * 0.6; x = event.clientX; y = event.clientY;
  });
  const rest = (event: PointerEvent, act: () => void) => { clearTimeout(timer); if (event.pointerType === 'mouse') timer = window.setTimeout(act, sideways ? 220 : 40); };
  layer.addEventListener('pointerover', (event) => {
    const link = (event.target as Element).closest<HTMLElement>('a[data-s]');
    rest(event, () => { if (link?.isConnected && !link.classList.contains('is-on')) point(link); });
  });
  layer.addEventListener('pointerleave', () => clearTimeout(timer));
  layer.addEventListener('focusin', (event) => { const link = (event.target as Element).closest<HTMLElement>('a[data-s]'); if (link?.matches(':focus-visible')) point(link); });
  layer.addEventListener('keydown', (event) => {
    const at = event.target as HTMLElement, column = at.closest<HTMLElement>('.cs-secs, .cs-texts, .cs-more');
    if (!column || !/^Arrow/.test(event.key)) return;
    event.preventDefault();
    const links = all('a', column), index = links.indexOf(at), back = () => layer.querySelector<HTMLElement>('a[data-s].is-on')?.focus();
    if (event.key === 'ArrowDown') links[index + 1]?.focus();
    else if (event.key === 'ArrowUp') { if (index > 0) links[index - 1].focus(); else if (column.matches('.cs-texts')) back(); else leave(event.key); }
    else if (event.key === 'ArrowRight') { if (column.matches('.cs-secs')) layer.querySelector<HTMLElement>('.cs-texts.is-on a')?.focus(); }
    else if (column.matches('.cs-texts')) back(); else leave(event.key);
  });
  return rest;
}

/** Fetches each part once. */
export function parts(load: (key: string) => Promise<string>) {
  const kept = new Map<string, Promise<string>>();
  return (key: string) => {
    let part = kept.get(key);
    if (!part) { part = load(key); part.catch(() => kept.delete(key)); kept.set(key, part); } // it may be asked for again
    return part;
  };
}
export async function textOf(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}
