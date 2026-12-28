import { cssColour, shapeOf, type Shape } from './shape';
import { createStage, type Framing, type Stage } from './stage';
import { initTools } from './tools';

const shapes = new Map<string, Shape>();
function read(node: HTMLElement): Shape {
  const title = node.dataset.title || node.textContent!.trim();
  let shape = shapes.get(title);
  if (!shape) shapes.set(title, shape = shapeOf(title, node.dataset.rings || '', node.dataset.hue || '0'));
  return shape;
}
const small = () => matchMedia('(max-width: 860px)').matches;
const STANDING = (): Framing => (small() ? { x: 0, y: -0.04, distance: 4.9 } : { x: innerWidth > 1180 ? 0.38 : 0.46, y: 0.24, distance: innerWidth > 1180 ? 4.5 : 5.2 });

/** The list of categories: whichever is pointed at, focused or, on a phone,
 * scrolled to, stands on the stage. Choosing one is an ordinary link. */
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
  const follow = () => {
    if (!small() || !host.offsetParent) return;
    const line = innerHeight * 0.68;
    const near = links.reduce((best, link) => (Math.abs(link.getBoundingClientRect().top - line) < Math.abs(best.getBoundingClientRect().top - line) ? link : best));
    choose(near);
  };
  (host.closest('.menu-panel') || window).addEventListener('scroll', follow, { passive: true });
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

/** The plan of one category beside its articles. The ring of the section being
 * read stands up, so the picture also says how far one has come. */
function initPlan(art: HTMLElement) {
  const canvas = art.querySelector('canvas'), text = art.parentElement?.querySelector<HTMLElement>('.split-text');
  if (!canvas || !text || art.dataset.ready !== undefined) return;
  art.dataset.ready = '';
  const shape = read(canvas), parts = [...text.querySelectorAll<HTMLElement>('.part')];
  document.documentElement.style.setProperty('--stage-tone', cssColour(shape.tone, 0.35));
  const stage = createStage(canvas, shape, true, () => (small() ? { x: 0.42, y: 0.1, distance: 5.6 } : { x: 0, y: 0.12, distance: Math.max(4.7, 4.7 * 1.02 * art.clientHeight / Math.max(1, art.clientWidth)) }));
  parts.forEach((part, index) => part.style.setProperty('--ring', cssColour(shape.colour[index] || shape.tone, 0.25)));
  const go = (index: number, smooth = false) => {
    const part = parts[index];
    if (!part) return;
    // A copied address leads to the section that is shown.
    history.replaceState(history.state, '', `#${part.id}`);
    part.scrollIntoView({ behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
  };
  const tell = initTools(text, parts, go);
  let pointed = -1, reading = -1;
  const show = () => stage.lift(pointed >= 0 ? pointed : reading);
  const place = () => {
    const line = innerHeight * (small() ? 0.5 : 0.36);
    reading = parts.findIndex((part) => part.getBoundingClientRect().bottom > line);
    if (reading < 0) reading = parts.length - 1;
    parts.forEach((part, index) => part.classList.toggle('is-read', index === reading));
    tell(reading);
    show();
  };
  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);
  place();
  parts.forEach((part, index) => {
    part.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') { pointed = index; show(); } });
    part.addEventListener('pointerleave', () => { pointed = -1; show(); });
  });
  const label = document.createElement('div');
  label.className = 'split-label'; label.setAttribute('aria-hidden', 'true'); label.hidden = true;
  art.append(label);
  art.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    pointed = stage.at(event.clientX, event.clientY); show();
    label.hidden = pointed < 0;
    if (pointed < 0) return;
    const box = art.getBoundingClientRect();
    label.textContent = parts[pointed]?.querySelector('h2')?.textContent || '';
    label.style.left = `${Math.min(event.clientX - box.left + 16, box.width - label.offsetWidth - 12)}px`;
    label.style.top = `${event.clientY - box.top - 44}px`;
  });
  art.addEventListener('pointerleave', () => { pointed = -1; label.hidden = true; show(); });
  handle(art, stage, (ring) => go(ring, true));
}

export function initStages(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-stage]').forEach((host) => {
    if (host.dataset.stage === 'flat') initPlan(host);
    else if (host.dataset.stage !== 'menu') initList(host);
  });
}
export { initList };
