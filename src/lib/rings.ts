/**
 * Growth rings: the site's one illustration. The same seed always draws the
 * same rings, so an article keeps its own mark on every page and device.
 */
export interface Point { x: number; y: number }
export interface RingOptions { seed: string; count: number; radius: number; cx: number; cy: number }

function hash(text: string): number {
  let value = 2166136261;
  for (const character of text) value = Math.imul(value ^ character.codePointAt(0)!, 16777619);
  return value >>> 0;
}

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (value: number) => Math.round(value * 10) / 10;

export function growthRings({ seed, count, radius, cx, cy }: RingOptions) {
  const next = random(hash(seed));
  const phases = [next(), next(), next()].map(value => value * Math.PI * 2);
  // Neighbours share one deformation, so rings vary in width but never cross.
  const gaps = Array.from({ length: count }, () => 0.72 + next() * 0.56);
  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  let travelled = 0;
  const radii = gaps.map(gap => (travelled += gap) / total * radius);
  const point = (ring: number, angle: number): Point => {
    const base = radii[ring];
    const wobble = 1 + 0.055 * Math.sin(2 * angle + phases[0]) + 0.035 * Math.sin(3 * angle + phases[1])
      + 0.012 * Math.sin(5 * angle + phases[2]);
    return { x: round(cx + Math.cos(angle) * base * wobble), y: round(cy + Math.sin(angle) * base * wobble) };
  };
  /** An open arc between two angles in degrees, clockwise from three o'clock. */
  const arc = (ring: number, from: number, to: number) => {
    const steps = Math.max(2, Math.ceil(Math.abs(to - from) / 5));
    return Array.from({ length: steps + 1 }, (_, step) => {
      const { x, y } = point(ring, (from + (to - from) * step / steps) * Math.PI / 180);
      return `${step ? 'L' : 'M'}${x} ${y}`;
    }).join('');
  };
  const closed = (ring: number) => {
    const size = Math.min(40, Math.max(16, Math.round(radii[ring] / 7)));
    const points = Array.from({ length: size }, (_, index) => point(ring, index / size * Math.PI * 2));
    const middle = (a: Point, b: Point) => `${round((a.x + b.x) / 2)} ${round((a.y + b.y) / 2)}`;
    return `M${middle(points[size - 1], points[0])}` + points
      .map((current, index) => `Q${current.x} ${current.y} ${middle(current, points[(index + 1) % size])}`).join('') + 'Z';
  };
  return { point, arc, paths: radii.map((_, ring) => closed(ring)) };
}

/** Longer reads grow more rings: one more for each three minutes, from three to eight. */
export const ringsForMinutes = (minutes: number) =>
  Math.min(8, Math.max(3, 2 + Math.ceil((Number.isFinite(minutes) ? minutes : 1) / 3)));

export const TONES = 6;
/** A category keeps one of six colours everywhere it appears. */
export const toneOf = (category: string) => String(hash(category || '文章') % TONES);
