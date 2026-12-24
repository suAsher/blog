import { describe, expect, it } from 'vitest';
import { growthRings, ringsForMinutes, toneOf, TONES } from '../../src/lib/rings';

const options = { count: 8, radius: 100, cx: 0, cy: 0 };

describe('growth rings', () => {
  it('draws the same rings for the same seed and different ones otherwise', () => {
    const first = growthRings({ ...options, seed: 'a' });
    expect(growthRings({ ...options, seed: 'a' }).paths).toEqual(first.paths);
    expect(growthRings({ ...options, seed: 'b' }).paths).not.toEqual(first.paths);
    expect(first.paths).toHaveLength(8);
    expect(first.paths.join('')).not.toContain('NaN');
  });

  it('never lets neighbouring rings touch', () => {
    for (let seed = 0; seed < 40; seed++) {
      const rings = growthRings({ ...options, seed: `article-${seed}` });
      for (let degree = 0; degree < 360; degree += 15) {
        const distances = Array.from({ length: 8 }, (_, ring) => {
          const { x, y } = rings.point(ring, degree * Math.PI / 180);
          return Math.hypot(x, y);
        });
        distances.slice(1).forEach((distance, index) => expect(distance).toBeGreaterThan(distances[index] + 1));
      }
    }
  });

  it('adds rings with reading time within limits', () => {
    expect([0, 1, 3, 4, 12, 90, NaN].map(ringsForMinutes)).toEqual([3, 3, 3, 4, 6, 8, 3]);
  });

  it('keeps a category on one known tone', () => {
    expect(toneOf('Linux')).toBe(toneOf('Linux'));
    for (const name of ['', 'Go', '网络', '容器']) expect(Number(toneOf(name))).toBeLessThan(TONES);
  });
});
