import { createStage, type Stage } from '../../reader-kit/stage/stage';
import { MAX, shapeOf, TONES, type Colour, type Shape } from '../../reader-kit/stage/shape';

export interface Chapter { key: string; title: string; hue: number; articles: number; views: number }
const linear = (hex: string) => [1, 3, 5].map((at) => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2) as Colour;

/** The whole space as one sculpture: a ring for each chapter, as wide as it has
 * articles and as tall as it was read. The outer ones stay lower, or they would
 * hide the rest. Before anything was counted all are low. */
export function shapeOfSpace(chapters: Chapter[]): Shape {
  const shown = chapters.slice(0, MAX), shape = shapeOf('asher', shown.map((chapter) => Math.max(1, chapter.articles)).join(','), '0');
  const most = Math.max(0, ...shown.map((chapter) => chapter.views));
  shown.forEach((chapter, index) => {
    const inward = 1 - index / Math.max(1, shown.length - 1);
    shape.height[index] = 0.1 + 0.22 * inward ** 1.4 + (index % 2 ? 0 : 0.05) + (most ? (0.14 + 0.4 * inward) * (chapter.views / most) ** 0.7 : 0.14 * inward);
    shape.colour[index] = linear(TONES[chapter.hue % TONES.length][index % 4 === 3 ? 2 : 1]);
  });
  shape.tone = linear('#4763e8');
  return shape;
}

export function initRings(canvas: HTMLCanvasElement, row: HTMLElement, name: HTMLElement) {
  let stage: Stage | undefined, chapters: Chapter[] = [], pointed = -1, days = 7, calm = 0;
  const host = canvas.parentElement!;
  const say = () => {
    const chapter = chapters[pointed];
    if (!chapter) { name.replaceChildren(Object.assign(document.createElement('span'), { textContent: '一圈是一章：宽度看文章数，高度看阅读' })); return; }
    const title = document.createElement('strong'), facts = document.createElement('span');
    title.textContent = `${chapter.key} ${chapter.title}`;
    facts.textContent = `${chapter.articles} 篇 · ${days === 1 ? '今天' : `${days} 天`}被读 ${chapter.views} 次`;
    name.replaceChildren(title, facts);
  };
  const point = (index: number) => {
    if (index === pointed) return;
    pointed = index;
    [...row.children].forEach((button, at) => button.classList.toggle('is-on', at === index));
    stage?.lift(index); say();
  };
  host.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const box = host.getBoundingClientRect();
    stage?.lean((event.clientX - box.left) / box.width * 2 - 1, (event.clientY - box.top) / box.height * 2 - 1);
    if (!row.contains(event.target as Node)) point(stage?.at(event.clientX, event.clientY) ?? -1);
  });
  host.addEventListener('pointerleave', () => point(-1));
  return {
    show(next: Chapter[], span: number) {
      days = span;
      const shape = shapeOfSpace(next);
      if (stage) stage.show(shape); else stage = createStage(canvas, shape, false, () => ({ x: 0, y: 0.1, distance: host.clientWidth > 640 ? 4.3 : 5.2 }));
      if (next.length !== row.children.length) row.replaceChildren(...next.map((chapter, index) => {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = chapter.key; button.dataset.hue = String(chapter.hue); button.setAttribute('aria-label', `${chapter.key} ${chapter.title}`);
        button.addEventListener('pointerenter', () => point(index)); button.addEventListener('focus', () => point(index)); button.addEventListener('blur', () => point(-1));
        return button;
      }));
      chapters = next; say();
    },
    /** Somebody opened an article of this chapter just now. */
    pulse(key: string) {
      const index = chapters.findIndex((chapter) => chapter.key === key), button = row.children[index];
      if (index < 0) return;
      button?.classList.remove('is-hit'); void (button as HTMLElement | undefined)?.offsetWidth; button?.classList.add('is-hit');
      if (pointed >= 0) return;
      stage?.lift(index); clearTimeout(calm);
      calm = window.setTimeout(() => { if (pointed < 0) stage?.lift(-1); }, 1400);
    },
  };
}
