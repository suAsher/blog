import { control, make } from '../reader-kit/dom';

/** How far the reader has come, on the lower edge of the bar, and the way back
 * up once the beginning is out of sight. */
export function showLength(text: HTMLElement) {
  const header = document.querySelector<HTMLElement>('.site-header'), cover = document.querySelector('.cover-band');
  if (!header) return;
  const line = make('span', 'read-line');
  line.setAttribute('aria-hidden', 'true');
  header.append(line);
  const top = control('', 'to-top', () => {
    scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    // The button goes away at the top, so the focus moves on to the page.
    document.querySelector<HTMLElement>('.skip')?.focus({ preventScroll: true });
  }, '返回顶部');
  top.title = '返回顶部'; top.textContent = '↑'; top.hidden = true;
  document.body.append(top);
  let queued = false;
  const update = () => {
    queued = false;
    const box = text.getBoundingClientRect(), way = box.height - innerHeight * 0.6;
    line.style.transform = `scaleX(${way > 0 ? Math.min(1, Math.max(0, (header.offsetHeight - box.top) / way)) : 0})`;
    top.hidden = scrollY < innerHeight * 1.5;
    if (cover) header.classList.toggle('is-past', cover.getBoundingClientRect().bottom <= header.offsetHeight);
  };
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  addEventListener('scroll', soon, { passive: true });
  addEventListener('resize', soon);
  update();
}
