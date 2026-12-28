import { element, getState } from './shared';
import { returning } from './list-place';
import { initStages } from '../reader-kit/stage';

/** The pages of the classification inside the signed-in shell. */
export function showCategory(host: HTMLElement, body: string) {
  // Rendered by our own service from published titles, escaped by its templates.
  host.innerHTML = body;
  initStages(host);
  const state = getState();
  host.querySelectorAll<HTMLElement>('.part li[id^="a-"]').forEach((row) => {
    const entry = state[row.id.slice(2)];
    if (entry?.read) row.querySelector('a')!.append(element('span', 'part-state', '已读'));
    else if (entry?.progress) row.querySelector('a')!.append(element('span', 'part-state', `读到 ${Math.round(entry.progress)}%`));
  });
}

/** The "返回文章" link returns to a list as well as the browser's own button. */
export const cameBack = () => returning() || /^\/articles\/[^/]+\/$/.test(document.referrer.startsWith(location.origin) ? new URL(document.referrer).pathname : '');

// These pages are filled after they open, so coming back has to find the row itself.
const key = () => `asher-category-scroll:${location.pathname}${location.search}`;
export function restoreScroll() {
  if (location.hash) { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView(); return; }
  try {
    const kept = Number(sessionStorage.getItem(key()));
    if (kept && cameBack()) scrollTo({ top: kept, behavior: 'instant' });
  } catch { /* Opens at the top. */ }
}
addEventListener('pagehide', () => { try { sessionStorage.setItem(key(), String(scrollY)); } catch { /* Not needed to read. */ } });
