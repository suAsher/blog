import { make } from '../../reader-kit/dom';
import { initPress } from './glass';
import { calm, Spring } from './spring';

/** Beside the text one plate slides from heading to heading; on the drawing of
 * the article a needle shows the place; where there is no room for the contents,
 * a pill says the heading and opens them as a sheet. */
export function initReading() {
  const toc = document.querySelector<HTMLElement>('.toc'), list = toc?.querySelector<HTMLElement>('ol');
  if (toc && list) {
    const plate = make('span', 'toc-lens');
    plate.setAttribute('aria-hidden', 'true');
    toc.querySelector('details')!.append(plate);
    const draw = () => { plate.style.transform = `translateY(${top.value}px)`; plate.style.height = `${Math.max(0, tall.value)}px`; };
    const tall: Spring = new Spring(0, () => { if (top) draw(); }, 0.4, 0), top: Spring = new Spring(0, draw, 0.4, 0.15);
    const pill = make('button', 'now glass'), name = make('b');
    pill.type = 'button';
    pill.setAttribute('aria-haspopup', 'dialog');
    pill.append(make('small', '', '本文目录'), name);
    document.body.append(pill);
    initPress([pill]);
    let placed = false, sheet: HTMLDialogElement | undefined;
    const tell = () => {
      const link = toc.querySelector<HTMLElement>('a[aria-current]');
      name.textContent = link?.textContent || toc.querySelector('a:not(.is-behind)')?.textContent || (document.querySelector('.gate.is-all') ? '登录后阅读' : '试读部分');
      plate.style.opacity = link ? '1' : '0';
      if (!link?.offsetHeight) return;
      const at = link.getBoundingClientRect().top - plate.parentElement!.getBoundingClientRect().top;
      if (placed) { top.to(at); tall.to(link.offsetHeight); } else { top.set(at); tall.set(link.offsetHeight); placed = true; }
    };
    new MutationObserver(tell).observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'class'] });
    new ResizeObserver(() => { placed = false; tell(); }).observe(list);
    tell();
    pill.addEventListener('click', () => {
      sheet?.remove();
      const box = sheet = make('dialog', 'sheet-toc'), copy = list.cloneNode(true) as HTMLElement, title = make('h2', '', '本文目录');
      title.id = 'sheet-toc-title';
      box.setAttribute('aria-labelledby', title.id);
      const find = make('button', 'sheet-look', '本文查找');
      find.type = 'button';
      find.addEventListener('click', () => { box.close(); dispatchEvent(new CustomEvent('asher:look')); });
      box.append(title, ...(document.querySelector('.gate.is-all') ? [] : [find]), copy);
      box.addEventListener('click', (event) => { if (event.target === box || (event.target as Element).closest('a')) box.close(); });
      document.body.append(box);
      box.showModal();
      copy.querySelector<HTMLElement>('a[aria-current]')?.scrollIntoView({ block: 'center' });
    });
  }

  const strip = document.querySelector<SVGSVGElement>('.p-cut .section'), text = document.querySelector<HTMLElement>('.prose');
  if (!strip || !text) return;
  const needle = make('span', 'needle');
  needle.setAttribute('aria-hidden', 'true');
  strip.parentElement!.append(needle);
  const at = new Spring(0, (value) => { needle.style.transform = `translateX(${value * strip.clientWidth}px)`; }, 0.3, 0);
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  let held = false, moved = false, queued = 0;
  const follow = () => { queued = 0; if (moved) return; const box = text.getBoundingClientRect(); at.to(clamp((120 - box.top) / box.height)); };
  addEventListener('scroll', () => { queued ||= requestAnimationFrame(follow); }, { passive: true });
  new ResizeObserver(() => at.set(at.value)).observe(strip);
  const place = (event: PointerEvent) => { const box = strip.getBoundingClientRect(); return clamp((event.clientX - box.x) / box.width); };
  strip.addEventListener('pointerdown', (event) => { held = !event.button; });
  addEventListener('pointermove', (event) => { if (held && event.buttons) { moved = true; at.to(place(event)); } });
  addEventListener('pointerup', (event) => {
    if (held && moved) { const box = text.getBoundingClientRect(); scrollTo({ top: scrollY + box.top + place(event) * box.height - 120, behavior: calm.matches ? 'auto' : 'smooth' }); }
    held = false;
    setTimeout(() => { moved = false; });
  });
  addEventListener('pointercancel', () => { held = moved = false; });
  strip.addEventListener('click', (event) => { if (moved) event.preventDefault(); }, true);
  strip.addEventListener('dragstart', (event) => event.preventDefault());
  follow();
}
