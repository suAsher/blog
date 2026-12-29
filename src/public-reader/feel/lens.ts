import { make } from '../../reader-kit/dom';
import { initGlass } from './glass';
import { rubber, Spring } from './spring';

const CHOSEN = '[aria-current], [aria-pressed="true"]';
const ready = new WeakSet<HTMLElement>();

/** One lens slides under the choice in a row of links or buttons. It can also be
 * held and drawn to another one. Where it goes, that link or button is clicked. */
export function initLens(row: HTMLElement) {
  const items = [...row.querySelectorAll<HTMLElement>(':scope > a, :scope > button')];
  if (!items.length || ready.has(row)) return;
  ready.add(row);
  const chosen = () => items.find((item) => item.matches(CHOSEN));
  // Coming from another page it is there already, and may still be sliding.
  const lens = row.querySelector<HTMLElement>(':scope > .lens') || make('span', 'lens');
  lens.setAttribute('aria-hidden', 'true');
  if (!lens.isConnected) row.prepend(lens);
  row.classList.add('has-lens');
  let raised = 0, speed = 0;
  const paint = () => {
    // Fast glass is drawn out along its way.
    const pull = Math.min(Math.abs(speed) / 5200, 0.16);
    lens.style.transform = `translateX(${left.value}px) scale(${1 + pull + raised * 0.05}, ${1 - pull * 0.7 + raised * 0.16})`;
    lens.style.width = `${Math.max(0, width.value)}px`;
  };
  const left: Spring = new Spring(0, (_, now) => { speed = now; if (width) paint(); }, 0.42, 0.2);
  const width: Spring = new Spring(0, () => paint(), 0.42, 0.1);
  const lift = new Spring(0, (value) => { raised = value; paint(); }, 0.3, 0.3);
  const place = (item: HTMLElement | undefined, now = false) => {
    lens.style.opacity = item ? '1' : '0';
    if (!item) return;
    if (now) { left.set(item.offsetLeft); width.set(item.offsetWidth); } else { left.to(item.offsetLeft); width.to(item.offsetWidth); }
  };
  initGlass([lens], 16);
  let held: { id: number; x: number; from: HTMLElement; over?: HTMLElement; moved: boolean } | undefined, dragged = false;
  place(chosen(), true);
  new ResizeObserver(() => { if (!left.moving && !held) place(chosen(), true); }).observe(row);
  new MutationObserver(() => { if (!held) place(chosen()); }).observe(row, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-pressed'] });

  row.addEventListener('pointerdown', (event) => {
    const item = (event.target as Element).closest<HTMLElement>('a, button');
    if (event.button || !item || item !== chosen()) return;
    held = { id: event.pointerId, x: event.clientX, from: item, moved: false };
    lens.classList.add('is-up');
    row.classList.add('is-held');
    item.classList.add('is-over');
    lift.to(1);
  });
  addEventListener('pointermove', (event) => {
    if (!held || event.pointerId !== held.id) return;
    const by = event.clientX - held.x, { from } = held;
    if (Math.abs(by) > 6) held.moved = true;
    if (!held.moved) return;
    const last = items[items.length - 1], least = items[0].offsetLeft, most = last.offsetLeft + last.offsetWidth - from.offsetWidth, at = from.offsetLeft + by;
    left.feel(0.16, 0).to(at < least ? least + rubber(at - least, 60) : at > most ? most + rubber(at - most, 60) : at);
    const middle = left.goal + from.offsetWidth / 2, away = (item: HTMLElement) => Math.abs(item.offsetLeft + item.offsetWidth / 2 - middle);
    held.over?.classList.remove('is-over');
    from.classList.remove('is-over');
    held.over = items.reduce((best, item) => (away(item) < away(best) ? item : best));
    held.over.classList.add('is-over');
    width.to(held.over.offsetWidth);
  });
  const drop = (event: PointerEvent) => {
    if (!held || event.pointerId !== held.id) return;
    const { from, over, moved } = held, cancelled = event.type === 'pointercancel';
    held = undefined;
    lens.classList.remove('is-up');
    row.classList.remove('is-held');
    items.forEach((item) => item.classList.remove('is-over'));
    lift.to(0);
    left.feel(0.42, 0.2);
    if (!moved) return;
    const goal = !cancelled && over ? over : from;
    place(goal);
    // Let go where it was taken up: a press with an unsteady hand is still a press.
    if (goal === from) return;
    goal.click();
    // The click that ends the drag belongs to the drag.
    dragged = true;
    setTimeout(() => { dragged = false; });
  };
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', drop);
  row.addEventListener('click', (event) => { if (dragged && event.isTrusted) { event.preventDefault(); event.stopPropagation(); } }, true);
  row.addEventListener('dragstart', (event) => event.preventDefault());
}
