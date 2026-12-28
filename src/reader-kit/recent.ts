import { make } from './dom';

/** Which article this tab showed last, so that a list can point at it. */
const LAST = 'asher-last-read', CHOSEN = 'asherChosen';
const ARTICLE = /^\/(?:blog|articles)\/([a-f0-9]{32})\//;
const rows = '.part li > a, .cat-trail li > a, .cat-list li > a';

export function rememberArticle(id = ARTICLE.exec(location.pathname)?.[1]) {
  if (id) try { sessionStorage.setItem(LAST, id); } catch { /* The list only lacks a mark. */ }
}
export function forgetArticle() { try { sessionStorage.removeItem(LAST); } catch { /* Nothing was kept. */ } }

/** The link that was followed belongs to this entry of the history, so going
 * back finds the same one even when an article is listed more than once. */
export function rememberChoice(root: HTMLElement) {
  root.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (link && root.contains(link)) history.replaceState({ ...history.state, [CHOSEN]: link.getAttribute('href') }, '');
  }, { capture: true });
}

/** Marks the article just read. Coming from it by a link brings its row into
 * sight; going back leaves the page where it was and only returns the focus. */
export function markRecent(root: HTMLElement, kept = false) {
  root.querySelectorAll('.last-read').forEach((mark) => mark.remove());
  root.querySelectorAll('.is-last').forEach((row) => row.classList.remove('is-last'));
  let id: string | null = null;
  try { id = sessionStorage.getItem(LAST); } catch { /* Nothing was kept. */ }
  const way = kept ? 'back_forward' : (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
  const chosen = way === 'back_forward' ? history.state?.[CHOSEN] as string | undefined : undefined;
  const place = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  const all = [...root.querySelectorAll<HTMLAnchorElement>(rows)];
  const read = id ? all.filter((link) => link.pathname.includes(`/${id}/`)) : [];
  const row = read.find((link) => link.getAttribute('href') === chosen) || read.find((link) => place?.contains(link)) || read[0];
  if (row) {
    row.closest('li')!.classList.add('is-last');
    row.append(make('span', 'last-read', '刚刚读过'));
  }
  if (way === 'back_forward') (all.find((link) => link.getAttribute('href') === chosen) || row)?.focus({ preventScroll: true });
  else if (row && way === 'navigate' && document.referrer && new URL(document.referrer).pathname.includes(`/${id}/`)) {
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    row.focus({ preventScroll: true });
  }
}
