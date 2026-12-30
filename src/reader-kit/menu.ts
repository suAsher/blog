import { holdPlace } from './dom';

/** Behaviour of the main navigation. The entries are <details>, so they open
 * and every link works before this runs, or without it. */
export function initMenu(header: HTMLElement) {
  if (header.classList.contains('has-menu')) return;
  const button = header.querySelector<HTMLButtonElement>('.menu-button');
  const nav = header.querySelector<HTMLElement>('.site-nav');
  if (!nav) return;
  header.classList.add('has-menu');
  const items = () => [...nav.querySelectorAll<HTMLDetailsElement>('.menu-item')];
  const small = () => Boolean(button?.offsetParent);
  const closeAll = (except?: Element) => items().forEach((item) => { if (item !== except) item.open = false; });
  // What the page of entries covers is out of reach until it closes.
  let covered: HTMLElement[] = [], back: (() => void) | undefined;
  const sheet = (open: boolean) => {
    if (open === header.classList.contains('is-open')) return;
    if (open) back = holdPlace();
    header.classList.toggle('is-open', open);
    document.documentElement.classList.toggle('viewer-open', open);
    button?.setAttribute('aria-expanded', String(open));
    button?.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
    covered.forEach((node) => { node.inert = false; });
    covered = open ? [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.inert && !node.contains(header) && !node.matches('dialog, script, [role="status"]')) : [];
    covered.forEach((node) => { node.inert = true; });
    if (!open) { closeAll(); back?.(); back = undefined; return; }
    // A bar that scrolls away has to be in sight for its entries.
    if (getComputedStyle(header).position !== 'sticky') window.scrollTo({ top: 0, behavior: 'instant' });
    // The page of entries opens where the reader is.
    const here = items().find((item) => item.dataset.current !== undefined) || items()[0];
    if (here) here.open = true;
  };
  if (button) {
    button.hidden = false;
    button.addEventListener('click', () => sheet(!header.classList.contains('is-open')));
  }
  nav.addEventListener('toggle', (event) => {
    const item = event.target;
    if (!(item instanceof HTMLDetailsElement) || !item.open || small()) return;
    closeAll(item);
  }, true);
  // A mouse need only rest on an entry. What opened that way closes when the mouse
  // has gone; pressed, it stays until something else is pressed.
  let timer = 0, resting: HTMLDetailsElement | undefined;
  nav.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse' || small()) return;
    clearTimeout(timer);
    const item = (event.target as Element).closest<HTMLDetailsElement>('.menu-item');
    if (item && !item.open) timer = window.setTimeout(() => { item.open = true; resting = item; }, items().some((one) => one.open) ? 90 : 140);
    else if (!item && resting?.open) timer = window.setTimeout(() => { if (resting) resting.open = false; }, 200);
  });
  nav.addEventListener('pointerleave', () => { clearTimeout(timer); if (resting?.open) timer = window.setTimeout(() => { if (resting) resting.open = false; }, 280); });
  nav.addEventListener('click', (event) => {
    clearTimeout(timer);
    const item = (event.target as Element).closest('summary')?.parentElement;
    if (item && item === resting && resting.open) event.preventDefault();
    resting = undefined;
  });
  nav.addEventListener('dragstart', (event) => event.preventDefault());
  document.addEventListener('click', (event) => {
    if (!small() && event.target instanceof Element && !event.target.closest('.menu-item')) closeAll();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (header.classList.contains('is-open')) { sheet(false); button?.focus(); return; }
    const open = items().find((item) => item.open);
    if (!open) return;
    open.open = false;
    open.querySelector('summary')?.focus();
  });
  // Moving on with the keyboard leaves the panel, so it must not cover what comes next.
  nav.addEventListener('focusout', (event) => {
    if (small() || !(event.relatedTarget instanceof Node)) return;
    const from = event.target instanceof Element ? event.target.closest('.menu-item') : null;
    if (from instanceof HTMLDetailsElement && !from.contains(event.relatedTarget)) from.open = false;
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) { sheet(false); closeAll(); } });
  matchMedia('(max-width: 860px)').addEventListener('change', () => { if (header.classList.contains('is-open')) sheet(false); closeAll(); });
}

/** Marks the entry whose page is open. */
export function markHere(nav: ParentNode = document) {
  nav.querySelectorAll<HTMLAnchorElement>('.site-nav a').forEach((link) => {
    if (link.pathname + link.search === location.pathname + location.search) link.setAttribute('aria-current', 'page');
  });
}
