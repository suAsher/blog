/** The lines being read, kept for the way through the sign-in page and back. */
const PLACE = 'asher-back-to', FRESH = 30 * 60000;
interface Place { path: string; slug?: string; off: number; at: number }

const heads = () => [...document.querySelectorAll<HTMLElement>('.prose :is(h2, h3)[id]')];
export function keepPlace() {
  const head = heads().findLast((node) => node.getBoundingClientRect().top < innerHeight * 0.45);
  const place: Place = { path: location.pathname, slug: head?.id, off: head ? -head.getBoundingClientRect().top : scrollY, at: Date.now() };
  try { sessionStorage.setItem(PLACE, JSON.stringify(place)); } catch { /* The page opens at its beginning. */ }
}
export function returnToPlace() {
  let place: Place | undefined;
  try { place = JSON.parse(sessionStorage.getItem(PLACE) || 'null') || undefined; if (place?.path === location.pathname) sessionStorage.removeItem(PLACE); } catch { return; }
  if (!place || place.path !== location.pathname || Date.now() - place.at > FRESH || location.hash || place.off < 60 && !place.slug) return;
  const { slug, off } = place;
  const go = () => { const head = slug ? document.getElementById(slug) : undefined; scrollTo({ top: head ? head.getBoundingClientRect().top + scrollY + off : off, behavior: 'instant' }); };
  let moved = false;
  for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(kind, () => { moved = true; }, { once: true, passive: true });
  // Pictures and formulas above may still find their height.
  const again = () => { if (!moved) go(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', again, { once: true }); else again();
  addEventListener('load', () => requestAnimationFrame(again), { once: true });
  setTimeout(again, 700);
}
