import { element, getState } from './shared';
import { returning } from './list-place';
import { initChapter } from '../reader-kit/chapter';
import { initStages } from '../reader-kit/stage';

/** The pages of the classification inside the signed-in shell. */
export function showCategory(host: HTMLElement, body: string) {
  // Rendered by our own service from published titles, escaped by its templates.
  host.innerHTML = body;
  initStages(host);
  const mark = initChapter(host, (id) => getState()[id]);
  if (mark) document.addEventListener('reading:change', mark);
  const state = getState();
  host.querySelectorAll<HTMLAnchorElement>('.cat-trail ol a').forEach((link) => {
    const entry = state[/\/([a-f0-9]{32})\//.exec(link.pathname)?.[1] || ''];
    if (entry?.read) link.append(element('span', 'part-state', '已读'));
    else if (entry?.progress) link.append(element('span', 'part-state', `读到 ${Math.round(entry.progress)}%`));
  });
}

/** The "返回文章" link returns to a list as well as the browser's own button. */
export const cameBack = () => returning() || /^\/articles\/[^/]+\/$/.test(document.referrer.startsWith(location.origin) ? new URL(document.referrer).pathname : '');

// These pages are filled after they open, so coming back has to find the row itself.
const key = () => `asher-category-scroll:${location.pathname}${location.search}`;
export function restoreScroll() {
  let kept = 0;
  try { kept = Number(sessionStorage.getItem(key())); } catch { /* Opens at the top. */ }
  if (location.hash && !(kept && returning())) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  else if (kept && cameBack()) scrollTo({ top: kept, behavior: 'instant' });
}
addEventListener('pagehide', () => { try { sessionStorage.setItem(key(), String(scrollY)); } catch { /* Not needed to read. */ } });
