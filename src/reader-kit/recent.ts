import { make, stickyTop } from './dom';

/** Which article this tab showed last, so that a list can point at it. */
const LAST = 'asher-last-read', LEFT = 'asherLeft';
const ARTICLE = /^\/(?:blog|articles)\/([a-f0-9]{32})\//;
const rows = '.part li > a, .cat-trail li > a, .cat-list li > a';
/** How a list was left: the link that was followed, where it stood in the
 * window as a share of its height, and the words the list was narrowed to. */
interface Left { href?: string; at?: number; find?: string }

const left = (): Left => (history.state?.[LEFT] as Left | undefined) || {};
const keep = (part: Left) => history.replaceState({ ...history.state, [LEFT]: { ...left(), ...part } }, '');
const wentBack = () => /^(?:back_forward|reload)$/.test((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type || '');

export function rememberArticle(id = ARTICLE.exec(location.pathname)?.[1]) {
  if (id) try { sessionStorage.setItem(LAST, id); } catch { /* The list only lacks a mark. */ }
}
export function forgetArticle() { try { sessionStorage.removeItem(LAST); } catch { /* Nothing was kept. */ } }

/** The words a category was narrowed to, for coming back to it. */
export const rememberFind = (find: string) => { if ((left().find || '') !== find) keep({ find }); };
export const keptFind = () => (wentBack() ? left().find || '' : '');

/** The link that was followed belongs to this entry of the history, so going
 * back finds the same one even when an article is listed more than once. */
export function rememberChoice(root: HTMLElement) {
  document.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (!link) return;
    const listed = root.contains(link) && link.matches(rows);
    // Noted already here: whoever turns back at once has not waited for the article's own script.
    if (listed) rememberArticle(ARTICLE.exec(link.pathname)?.[1]);
    if (listed) keep({ href: link.getAttribute('href')!, at: link.getBoundingClientRect().top / innerHeight });
    // Left by another way: the browser's own place in the page is the right one.
    else if (left().href) keep({ href: undefined, at: undefined });
  }, { capture: true });
}

/** Puts a row where it stood, or in the middle; never under the bars. */
function place(row: HTMLElement, at = 0.4) {
  const least = stickyTop() + 90, most = innerHeight - row.offsetHeight - 24;
  const want = Math.max(Math.min(least, most), Math.min(most, at * innerHeight));
  const off = row.getBoundingClientRect().top - want;
  if (Math.abs(off) > 3) scrollBy({ top: off, behavior: 'instant' });
}

/** Marks the article just read, brings its row into sight and returns the focus
 * to it. `kept` is a page the browser had only put aside. */
export function markRecent(root: HTMLElement, kept = false) {
  root.querySelectorAll('.last-read').forEach((mark) => mark.remove());
  root.querySelectorAll('.is-last').forEach((row) => row.classList.remove('is-last'));
  let id: string | null = null;
  try { id = sessionStorage.getItem(LAST); } catch { /* Nothing was kept. */ }
  const way = kept ? 'back_forward' : (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
  const { href, at } = way === 'back_forward' ? left() : {};
  const target = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  const all = [...root.querySelectorAll<HTMLAnchorElement>(rows)];
  const read = id ? all.filter((link) => link.pathname.includes(`/${id}/`)) : [];
  const row = read.find((link) => link.getAttribute('href') === href) || read.find((link) => target?.contains(link)) || read[0];
  if (row) {
    row.closest('li')!.classList.add('is-last');
    row.append(make('span', 'last-read', row.querySelector('.lock') ? '刚刚打开' : '刚刚读过'));
  }
  const chosen = all.find((link) => link.getAttribute('href') === href);
  const from = way === 'navigate' && id && document.referrer.includes(`/${id}/`) ? row : undefined;
  const goal = chosen || from;
  if (!goal) { if (way === 'back_forward') row?.focus({ preventScroll: true }); return; }
  // The window may have another shape than before, so the row counts, not the distance.
  const before = history.scrollRestoration;
  history.scrollRestoration = 'manual';
  const settle = () => { place(goal, chosen ? at : undefined); goal.focus({ preventScroll: true }); };
  settle();
  const done = () => { settle(); history.scrollRestoration = before; };
  // Until the page has loaded, the browser may still move to the address's anchor.
  if (document.readyState === 'complete') requestAnimationFrame(done); else addEventListener('load', () => requestAnimationFrame(done), { once: true });
}
