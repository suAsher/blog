import { ApiError, requestJSON } from '../lib/documents';
import { initLevels } from '../reader-kit/levels';
import { initMenu, markHere } from '../reader-kit/menu';
import { forgetArticle } from '../reader-kit/recent';
import { putAway, signedOut } from '../reader-kit/owner';

/** The classification comes from the directory. It is kept for this tab only, so
 * the next page shows it at once; signing out removes it. */
const KEPT = 'asher-menu-v1';
const place = document.getElementById('nav-content');
const header = document.querySelector<HTMLElement>('.site-header');

if (header) initMenu(header);
initLevels();
markHere();
document.addEventListener('auth:clear', (event) => { forgetArticle(); try { sessionStorage.removeItem(KEPT); sessionStorage.removeItem('asher-levels'); } catch { /* Nothing was kept. */ } signedOut(); if ((event as CustomEvent<{ reason?: string }>).detail?.reason === 'logout') setTimeout(() => putAway(false)); });

if (place) {
  void requestJSON<{ menu: string; revision: string }>('/api/catalog/menu').then((fresh) => {
    // An open panel is not pulled from under the reader; the next page has the new one.
    if (place.dataset.revision !== fresh.revision && !place.querySelector('details[open]')) {
      // Rendered by our own service from published titles, escaped by its templates.
      place.innerHTML = fresh.menu;
      place.dataset.revision = fresh.revision;
      markHere();
      initLevels();
    }
    try { sessionStorage.setItem(KEPT, JSON.stringify(fresh)); } catch { /* The menu loads again on the next page. */ }
  }).catch((error) => {
    if (!(error instanceof ApiError) || error.status !== 404) return;
    // The space has no directory, or no longer has one: two plain links do.
    try { sessionStorage.removeItem(KEPT); } catch { /* Nothing was kept. */ }
    if (!place.dataset.revision) return;
    delete place.dataset.revision;
    place.replaceChildren(...[['/articles/', '文章'], ['/catalog/', '技术目录']].map(([href, label]) => { const link = document.createElement('a'); link.href = href; link.textContent = label; return link; }));
  });
}
