/**
 * Where the reader was in a list that is drawn only after its data arrives. The
 * browser gives up on its own scroll position before that, so keep the item on
 * screen and its distance from the top.
 */
export interface ListPlace { search: string; item: string; top: number; count: number }

const navigation = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type;
/** Back, forward and reload return to a list; other visits start it anew. */
export const returning = () => navigation() === 'back_forward' || navigation() === 'reload';

export function readPlace(key: string): ListPlace | undefined {
  try {
    const place = JSON.parse(sessionStorage.getItem(key) || 'null') as ListPlace | null;
    return place && place.search === location.search && typeof place.item === 'string' && Number.isFinite(place.top) &&
      Number.isInteger(place.count) && place.count > 0 && place.count <= 1000 ? place : undefined;
  } catch { return undefined; }
}

/** An empty list says nothing about the place: the page may be left before it is drawn. */
export function savePlace(key: string, items: HTMLElement[], nameOf: (item: HTMLElement) => string, extended = false) {
  if (!items.length) return;
  try {
    if (window.scrollY < 200 && !extended) { sessionStorage.removeItem(key); return; }
    const item = items.find(element => element.getBoundingClientRect().bottom > 100) ?? items.at(-1)!;
    const place: ListPlace = { search: location.search, item: nameOf(item), top: Math.round(item.getBoundingClientRect().top), count: items.length };
    sessionStorage.setItem(key, JSON.stringify(place));
  } catch { /* The list still works from its start. */ }
}

export function restorePlace(place: ListPlace, items: HTMLElement[], nameOf: (item: HTMLElement) => string): boolean {
  const item = items.find(element => nameOf(element) === place.item);
  if (item) window.scrollTo({ top: item.getBoundingClientRect().top + window.scrollY - place.top, behavior: 'instant' });
  return Boolean(item);
}
