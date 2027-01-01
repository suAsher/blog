import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { ALIKE, answers, fold, has, SHORT, wordsOf } from '../../src/reader-kit/terms';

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
  for (const asked of ['线程，队列', '线程、队列', '「线程」 队列？']) expect(wordsOf(asked)).toEqual(['线程', '队列']);
  for (const kept of ['json.dumps', 'c++', 'a/b', '1,024', '!=']) expect(wordsOf(kept)).toEqual([kept]);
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

test('the star map finds what the search over the site finds', () => {
  const source = readFileSync(new URL('../../auth/catalog/reach.go', import.meta.url), 'utf8');
  const list = /range \[\]\[\]string\{(.*)\} \{/.exec(source)![1];
  expect(ALIKE).toEqual([...list.matchAll(/\{([^{}]+)\}/g)].map(([, names]) => [...names.matchAll(/"([^"]+)"/g)].map(([, name]) => name)));
  const title = 'Kubernetes Service 详解｜从服务名、端口到真正接单的 Pod';
  for (const query of ['k8s svc', 'K8S service', 'svc', 'Kubernetes Serv', 'service 详解']) expect(answers(title, query)).toBe(true);
  expect(answers(title, 'k8s ingress')).toBe(false);
  expect(answers('K8s 排障', 'kubernetes')).toBe(true);
});
