import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fold, has, SHORT, wordsOf } from '../../src/reader-kit/terms';

test('the page and the server know the same short names', () => {
  const source = readFileSync(new URL('../../auth/catalog/search.go', import.meta.url), 'utf8');
  const map = /synonyms = map\[string\]string\{([^}]*)\}/.exec(source)![1];
  expect(SHORT).toEqual(Object.fromEntries([...map.matchAll(/"([^"]+)": "([^"]+)"/g)].map(([, short, full]) => [short, full])));
});

test('spaces between Chinese and Latin do not matter', () => {
  expect(wordsOf('GB300实测06')).toEqual(['gb300', '实测', '06']);
  expect(wordsOf(' ＧＢ300　实测 06 ')).toEqual(['gb300', '实测', '06']);
  expect(wordsOf('K8s svc')).toEqual(['kubernetes', 'service']);
  expect(wordsOf('08.05')).toEqual(['08.05']);
  expect(wordsOf('constructor')).toEqual(['constructor']);
});

test('Latin words begin at a word, and only the last may be unfinished', () => {
  const title = fold('GB300 实测 06｜EP16 吞吐 | 15.03 推理');
  expect(has(title, 'b300')).toBe(false);
  expect(has(title, 'gb300')).toBe(true);
  expect(has(title, 'gb3')).toBe(false);
  expect(has(title, 'gb3', true)).toBe(true);
  expect(has(title, '实测')).toBe(true);
  expect(has(fold('GB300 与 B300'), 'b300')).toBe(true);
});
