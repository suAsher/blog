import { make } from '../reader-kit/dom';

/** A route goes on while its articles lead to others: from one of those the way
 * back to the step is offered, until the reader leaves the route. */
const ROUTE = 'asher-route-v1', FRESH = 2 * 3600000;
interface Route { trail: string; name: string; href: string; at: number }
const ARTICLE = /^\/blog\/[0-9a-f]{32}\/$/;

export function initRoute() {
  if (!ARTICLE.test(location.pathname)) return;
  const line = document.querySelector<HTMLElement>('.on-trail'), trail = new URLSearchParams(location.search).get('trail');
  const forget = () => { try { sessionStorage.removeItem(ROUTE); } catch { /* It ends by itself. */ } };
  document.addEventListener('click', (event) => { if ((event.target as Element).closest('[data-leave-trail]')) forget(); }, { capture: true });
  if (line && trail) {
    const name = line.querySelector('span')?.textContent?.trim() || '';
    try { sessionStorage.setItem(ROUTE, JSON.stringify({ trail, name, href: location.pathname + location.search, at: Date.now() } satisfies Route)); } catch { /* The links of the route still lead along it. */ }
    return;
  }
  let route: Route | undefined;
  try { route = JSON.parse(sessionStorage.getItem(ROUTE) || 'null') || undefined; } catch { return; }
  if (!route) return;
  // Only an article that another article led to belongs to the way.
  let from = ''; try { from = new URL(document.referrer).pathname; } catch { /* Opened by itself. */ }
  const again = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type !== 'navigate';
  if (Date.now() - route.at > FRESH || !again && !ARTICLE.test(from)) { forget(); return; }
  const place = document.querySelector('.place');
  if (!place || place.querySelector('.way')) return;
  const way = make('p', 'way off-trail'), back = make('a', '', '回到路线'), leave = make('button', '', '不读了');
  back.href = route.href; leave.type = 'button';
  leave.addEventListener('click', () => { forget(); way.remove(); });
  way.append(make('span', '', `这篇不在路线里。你正${route.name}`), back, leave);
  place.append(way);
}
