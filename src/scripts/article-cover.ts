import { titleParts } from '../lib/editorial-reader';
import { growthRings, ringsForMinutes } from '../lib/rings';
import { articleRings, element } from './shared';

interface Subject { id: string; title: string; readingMinutes: number }
const SVG = 'http://www.w3.org/2000/svg';
const SIZE = 900;

function node(name: string, attributes: Record<string, string | number>, className = '') {
  const part = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) part.setAttribute(key, String(value));
  if (className) part.setAttribute('class', className);
  return part;
}

/** Lets a large title break between words, never inside one. Adds no text. */
function headlineNode(text: string): HTMLElement {
  const line = element('span', 'title-headline');
  if (typeof Intl.Segmenter !== 'function') { line.textContent = text; return line; }
  line.classList.add('is-worded');
  let previous = '';
  for (const { segment, isWordLike } of new Intl.Segmenter('zh', { granularity: 'word' }).segment(text)) {
    // Punctuation stays with the word before it; an opening mark with the one after.
    if (previous && isWordLike && !/[（(「『“‘《【/._-]$/.test(previous)) line.append(document.createElement('wbr'));
    line.append(segment);
    previous = segment;
  }
  return line;
}

/** The title keeps its exact text; only its two halves are set differently. */
export function titleNodes(title: string): HTMLElement[] {
  const { kicker, headline } = titleParts(title);
  return kicker
    ? [element('span', 'title-kicker', kicker), element('span', 'title-divider', '｜'), headlineNode(headline)]
    : [headlineNode(headline)];
}

/** The article's own growth rings, the ones its card shows, grown out behind the
 * title. A numbered chapter carries its number at the heart. */
export function drawCoverRings(target: HTMLElement | null, { id, title, readingMinutes }: Subject) {
  if (!target) return;
  const { number } = titleParts(title);
  const count = ringsForMinutes(readingMinutes) + 9;
  const middle = SIZE / 2;
  const rings = growthRings({ seed: id, count, radius: SIZE * 0.62, cx: middle, cy: middle });
  const svg = node('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, fill: 'none', focusable: 'false' });
  // The number needs the innermost rings' room.
  rings.paths.forEach((d, ring) => {
    if (ring < number.length) return;
    const path = node('path', { d }, 'cover-ring'); path.style.setProperty('--ring', String(ring)); svg.append(path);
  });
  for (const [ring, from, to, name] of [[Math.round(count * 0.5), -44, 16, 'cover-arc'], [Math.round(count * 0.36), 194, 240, 'cover-arc is-second']] as const) {
    const end = rings.point(ring, (to * Math.PI) / 180);
    svg.append(node('path', { d: rings.arc(ring, from, to), pathLength: 1 }, name), node('circle', { cx: end.x, cy: end.y, r: 6 }, name));
  }
  if (number) {
    const text = node('text', { x: middle, y: middle, dy: '0.36em', 'text-anchor': 'middle' }, 'cover-numeral');
    text.textContent = number; svg.append(text);
  } else svg.append(node('circle', { cx: middle, cy: middle, r: 7 }, 'cover-core'));
  target.replaceChildren(svg);
}

/** The small mark beside the reading progress: its rings light up from the heart. */
export function drawReadingRings(target: HTMLElement | null, article: Subject) {
  if (!target) return;
  const svg = articleRings(article, 40);
  const rings = [...svg.querySelectorAll<SVGElement>('path')];
  svg.style.setProperty('--rings', String(rings.length));
  rings.forEach((ring, index) => ring.style.setProperty('--ring', String(index)));
  target.replaceChildren(svg);
}
