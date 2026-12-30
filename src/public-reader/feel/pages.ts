import { Spring, calm } from './spring';

const root = document.documentElement, narrow = matchMedia('(max-width: 1099px)');
const one = <T extends HTMLElement>(what: string, within: ParentNode = document) => within.querySelector<T>(what);

/** The large title leaves the page, and its small one takes the place of the name. */
export function initTitle() {
  const title = one('main h1'), inline = one('.inline-title'), bar = one('.bar');
  if (inline && title && !document.body.classList.contains('home')) {
    const copy = title.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.tile').forEach((part) => part.remove());
    inline.textContent = copy.textContent!.trim();
  }
  let last = scrollY, queued = 0;
  const follow = () => {
    queued = 0;
    const y = scrollY;
    root.classList.toggle('is-scrolled', y > 6);
    if (title && inline?.textContent) root.classList.toggle('has-inline', title.getBoundingClientRect().bottom < 40);
    if (bar?.isConnected) { const style = getComputedStyle(bar); root.classList.toggle('is-stuck', style.position === 'sticky' && bar.getBoundingClientRect().top <= parseFloat(style.top) + 1); }
    // Reading on, the tabs make room for the text; turning back brings them again.
    if (Math.abs(y - last) > 8) {
      root.classList.toggle('is-mini', narrow.matches && y > last && y > 240 && Boolean(one('.now')));
      root.classList.toggle('is-away', y > last && y > 90); // where the names have a line of their own
      last = y;
    }
    if (y <= 6) root.classList.remove('is-away');
  };
  addEventListener('scroll', () => { queued ||= requestAnimationFrame(follow); }, { passive: true });
  follow();
}

/** The drawing of a chapter is drawn sideways where it does not fit, also by keyboard. */
export function initBand() {
  const band = one('.band-w');
  if (!band) return;
  const more = () => band.classList.toggle('is-more', band.scrollLeft + band.clientWidth < band.scrollWidth - 8);
  band.addEventListener('scroll', more, { passive: true });
  new ResizeObserver(() => { if (band.scrollWidth > band.clientWidth + 1) band.tabIndex = 0; else band.removeAttribute('tabindex'); more(); }).observe(band);
}

/** A folded group opens as tall as it is. */
export function initFolds(within: ParentNode) {
  within.querySelectorAll<HTMLDetailsElement>('.field-filters, .dir details').forEach((box) => {
    const summary = box.querySelector('summary');
    if (!summary) return;
    let shutting = false;
    const height = new Spring(0, (value) => { box.style.height = `${Math.max(0, value)}px`; }, 0.4, 0);
    summary.addEventListener('click', (event) => {
      if (calm.matches) return;
      event.preventDefault();
      const open = !box.open || shutting;
      if (!height.moving) height.set(box.offsetHeight);
      shutting = !open;
      if (open) box.open = true;
      box.style.overflow = 'hidden';
      const full = [...box.children].reduce((sum, part) => sum + (part as HTMLElement).offsetHeight, 0);
      height.to(open ? full : summary.offsetHeight, () => { if (shutting) box.open = false; shutting = false; box.style.height = box.style.overflow = ''; });
    });
  });
}

/** One step back is the browser's own step, when the reader came from inside. */
export function initBack() {
  one('[data-back]')?.addEventListener('click', (event) => {
    const before = (globalThis as { navigation?: { currentEntry?: { index: number }; entries(): { url: string | null }[] } }).navigation, at = before?.currentEntry?.index;
    if (!before || !at || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const last = before.entries()[at - 1]?.url;
    if (!last || new URL(last).pathname === location.pathname) return;
    event.preventDefault();
    history.back();
  });
}
