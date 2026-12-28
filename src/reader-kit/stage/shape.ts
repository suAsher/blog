/** The rings of one category: one for each part, as wide and as tall as that
 * part is rich. The same title always gives the same outline. */
export const MAX = 48;
export type Colour = [number, number, number];
export interface Shape {
  count: number;
  /** Outer edge and height of every ring, from the heart outwards. */
  radius: number[]; height: number[];
  colour: Colour[];
  /** Amplitudes of the outline's four waves, as cosine and sine. */
  wave: number[];
  tone: Colour;
}

/** Four shades for each of six tones: deep, full, light, and one that differs. */
export const TONES = [
  ['#16246b', '#4763e8', '#aebcf7', '#ffb84d'],
  ['#0a4457', '#1996b8', '#a5dcec', '#ffd98a'],
  ['#0b4a35', '#23a274', '#a9e2c9', '#ffd36b'],
  ['#39207a', '#805bea', '#cfc0f5', '#ff9ecb'],
  ['#6e2415', '#e0603f', '#f5c2b2', '#ffd98a'],
  ['#6b3c08', '#e09a2c', '#f3dcab', '#ff8f66'],
];
const ORDER = [1, 0, 2, 1, 0, 1, 2, 0, 1, 3, 0, 2, 1, 0];

const hash = (text: string) => {
  let value = 2166136261;
  for (const character of text) value = Math.imul(value ^ character.codePointAt(0)!, 16777619);
  return value >>> 0;
};
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};
const linear = (hex: string) => [1, 3, 5].map((at) => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2) as Colour;

export function shapeOf(title: string, rings: string, tone: string): Shape {
  const next = random(hash(title));
  const sizes = rings.split(',').map(Number).filter((size) => size > 0).slice(0, MAX);
  if (!sizes.length) sizes.push(1);
  const widths = sizes.map((size) => size ** 0.6), sum = widths.reduce((a, b) => a + b, 0), most = Math.max(...sizes);
  const shades = (TONES[Number(tone)] || TONES[0]).map(linear);
  const shift = Math.floor(next() * 5), count = sizes.length;
  const shape: Shape = { count, radius: [], height: [], colour: [], wave: [], tone: shades[1] };
  let edge = 0.13;
  for (let index = 0; index < MAX; index++) {
    if (index < count) {
      edge += widths[index] / sum * 0.87;
      const place = index / (count - 1 || 1);
      shape.height.push((0.1 + 0.3 * sizes[index] / most + 0.34 * (1 - place) ** 1.5 + (index % 2 ? 0 : 0.1) * (count > 20 ? 0.5 : 1)) * 0.92);
      shape.colour.push(shades[ORDER[(index + shift) % ORDER.length]]);
    } else {
      shape.height.push(0);
      shape.colour.push(shades[1]);
    }
    shape.radius.push(edge);
  }
  for (const size of [0.055, 0.034, 0.014, 0.007]) {
    const phase = next() * Math.PI * 2;
    shape.wave.push(Math.cos(phase) * size, Math.sin(phase) * size);
  }
  return shape;
}

const TURNS = [2, 3, 5, 9];
/** How far the outline swells at one angle. */
export const swell = (wave: ArrayLike<number>, angle: number) =>
  TURNS.reduce((sum, turns, at) => sum + wave[at * 2 + 1] * Math.sin(turns * angle) + wave[at * 2] * Math.cos(turns * angle), 1);

export const cssColour = (colour: Colour, lift = 0) =>
  `rgb(${colour.map((value) => Math.round(Math.min(1, value * (1 + lift) + lift * 0.1) ** (1 / 2.2) * 255)).join(' ')})`;
