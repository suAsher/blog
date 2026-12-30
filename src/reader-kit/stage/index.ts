import { cssColour, shapeOf, type Shape } from './shape';
import { createStage, type Framing, type Stage } from './stage';

const shapes = new Map<string, Shape>();
function read(node: HTMLElement): Shape {
  const title = node.dataset.title || node.textContent!.trim();
  let shape = shapes.get(title);
  if (!shape) shapes.set(title, shape = shapeOf(title, node.dataset.rings || '', node.dataset.hue || '0'));
  return shape;
}
const small = () => matchMedia('(max-width: 860px)').matches;
const STANDING = (): Framing => (small() ? { x: 0.3, y: 0.34, distance: 4.6 } : { x: innerWidth > 1180 ? 0.36 : 0.42, y: 0.3, distance: innerWidth > 1180 ? 4.7 : 5.4 });

/** The list of categories: whichever is pointed at or focused stands on the
 * stage. On a phone the first one stays. Choosing one is an ordinary link. */
function initList(host: HTMLElement) {
  const canvas = host.querySelector('canvas'), links = [...host.querySelectorAll<HTMLAnchorElement>('.stage-list li > a[data-rings]')];
  if (!canvas || !links.length || host.dataset.ready !== undefined) return;
  host.dataset.ready = '';
  const kept = links.find((link) => link.getAttribute('aria-current')) || links.find((link) => link.parentElement!.classList.contains('is-on')) || links[0];
  const stage = createStage(canvas, read(kept), false, STANDING);
  let on: HTMLAnchorElement | undefined;
  const choose = (link: HTMLAnchorElement) => {
    if (link === on) return;
    on = link;
    links.forEach((other) => other.parentElement!.classList.toggle('is-on', other === link));
    const shape = read(link);
    host.style.setProperty('--tone', cssColour(shape.tone, 0.35));
    stage.show(shape);
  };
  choose(kept);
  // Passing over a name on the way to another does not call it up.
  let wait = 0;
  for (const link of links) {
    link.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') { clearTimeout(wait); wait = window.setTimeout(() => choose(link), 90); } });
    link.addEventListener('pointerleave', () => clearTimeout(wait));
    link.addEventListener('focus', () => choose(link));
  }
  handle(host, stage, () => { on?.click(); });
}

/** Leaning with the pointer and turning with a drag. */
function handle(host: HTMLElement, stage: Stage, press: (ring: number) => void) {
  let from: number | undefined, moved = 0;
  host.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    stage.lean(event.clientX / innerWidth * 2 - 1, event.clientY / innerHeight * 2 - 1);
    if (from !== undefined) { moved += Math.abs(event.clientX - from); stage.turn((event.clientX - from) * 0.0009); from = event.clientX; }
  });
  // The canvas may be replaced by its flat drawing, so its host listens for it.
  host.addEventListener('pointerdown', (event) => { if (event.target instanceof HTMLCanvasElement) { from = event.clientX; moved = 0; } });
  addEventListener('pointerup', (event) => {
    if (from !== undefined && moved < 6 && event.target instanceof HTMLCanvasElement) { const ring = stage.at(event.clientX, event.clientY); if (ring >= 0) press(ring); }
    from = undefined;
  });
}

export function initStages(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-stage]').forEach((host) => {
    initList(host);
  });
}
