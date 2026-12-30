import { all, fill, parts, textOf, walk } from '../reader-kit/cascade';
import { make } from '../reader-kit/dom';

/** Every name in the bar unfolds: its sections, and beside the one that is
 * pointed at, the articles. A mouse need only rest there; the arrow keys go the
 * same way. The names are links all the same: pressed, or touched, they open
 * the page of the chapter. */
export function initTopics(row: HTMLElement) {
  const tabs = all<HTMLAnchorElement>('[data-topic]', row), header = row.closest('header')!, more = header.querySelector<HTMLTemplateElement>('template[data-more]');
  if (!tabs.length) return;
  const wide = matchMedia('(min-width: 900px)');
  const layer = make('div', 'cascade'), lens = make('span', 'tp-lens');
  layer.id = 'cascade'; layer.hidden = true; lens.setAttribute('aria-hidden', 'true');
  row.prepend(lens);
  let open: HTMLAnchorElement | undefined, timer = 0, turn = 0;
  const load = parts((key) => key === 'more' ? Promise.resolve(more?.innerHTML || '') : textOf(`/blog/catalog/tree/menu/${key}/`));
  /* The light under the names goes to the one that is open, and home again. */
  const home = () => tabs.find((tab) => tab.hasAttribute('aria-current'));
  const light = (tab: HTMLElement | undefined, now = false) => {
    lens.classList.toggle('is-there', Boolean(tab));
    if (!tab) return;
    if (now || !lens.style.width) lens.style.transition = 'none';
    lens.style.width = `${tab.offsetWidth}px`; lens.style.transform = `translateX(${tab.offsetLeft}px)`;
    if (lens.style.transition) { void lens.offsetWidth; lens.style.transition = ''; }
    lens.classList.toggle('is-home', tab === home() && tab !== open);
  };
  const shut = (back = false) => {
    clearTimeout(timer); turn++;
    if (!open) return;
    const tab = open;
    open = undefined;
    tab.setAttribute('aria-expanded', 'false'); tab.classList.remove('is-open');
    layer.hidden = true; layer.classList.remove('is-shown', 'is-moving');
    light(home());
    if (back) tab.focus();
  };
  const show = async (tab: HTMLAnchorElement, enter = false) => {
    clearTimeout(timer);
    if (!wide.matches) return;
    const mine = ++turn;
    let html: string;
    try { html = await load(tab.dataset.topic!); } catch { return; } // the name is a link
    if (mine !== turn || !html) return;
    const first = !open;
    if (open !== tab || first) {
      open?.classList.remove('is-open'); open?.setAttribute('aria-expanded', 'false');
      open = tab; tab.classList.add('is-open'); tab.setAttribute('aria-expanded', 'true');
      layer.hidden = false;
      layer.classList.toggle('is-small', tab.dataset.topic === 'more');
      fill(layer, html);
      lens.dataset.tone = layer.querySelector<HTMLElement>('.cs')?.dataset.tone || 'gray';
      const at = tab.getBoundingClientRect(), width = layer.offsetWidth, left = Math.max(20, Math.min(document.documentElement.clientWidth - width - 20, at.left - 26));
      layer.style.setProperty('--from', `${at.left + at.width / 2 - left}px`);
      layer.classList.toggle('is-moving', !first);
      layer.style.transform = `translateX(${left}px)`;
      layer.classList.add('is-shown');
      light(tab);
    }
    if (enter) layer.querySelector<HTMLElement>('.cs-secs a, .cs-more a')?.focus();
  };
  header.append(layer);
  for (const tab of tabs) {
    tab.setAttribute('aria-expanded', 'false'); tab.setAttribute('aria-controls', layer.id);
    tab.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse') return;
      void load(tab.dataset.topic!).catch(() => undefined);
      clearTimeout(timer);
      // Along the bar it changes at once; the first one waits for a moment's rest.
      timer = window.setTimeout(() => void show(tab), open ? 70 : 130);
    });
    tab.addEventListener('focus', () => { void load(tab.dataset.topic!).catch(() => undefined); });
    tab.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); void show(tab, true); }
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { const to = tabs[tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : -1)]; if (to) { event.preventDefault(); to.focus(); if (open) void show(to); } }
    });
    tab.addEventListener('click', () => clearTimeout(timer));
  }
  // A slow press that moves a little is a press, not the start of a drag.
  row.addEventListener('dragstart', (event) => event.preventDefault());
  const leave = (event: PointerEvent) => { if (event.pointerType === 'mouse') { clearTimeout(timer); timer = window.setTimeout(() => shut(), 280); } };
  row.addEventListener('pointerleave', leave); layer.addEventListener('pointerleave', leave);
  layer.addEventListener('pointerenter', () => clearTimeout(timer));
  walk(layer, (key) => { if (key === 'ArrowUp') shut(true); });
  addEventListener('keydown', (event) => { if (open && event.key === 'Escape') { event.preventDefault(); shut(true); } });
  layer.addEventListener('focusout', (event) => { const to = event.relatedTarget as Node | null; if (to && !layer.contains(to) && !row.contains(to)) shut(); });
  addEventListener('pointerdown', (event) => { if (open && !layer.contains(event.target as Node) && !row.contains(event.target as Node)) shut(); });
  wide.addEventListener('change', () => shut());
  addEventListener('pageshow', () => shut());
  new ResizeObserver(() => light(open || home(), true)).observe(row);
}
