/** Puts the figures of the measurement cards into a running site, through its API.
 *
 *   node scripts/import-field-charts.mjs DIR            only checks, and says what does not pass
 *   node scripts/import-field-charts.mjs DIR --write    stores what passes
 *
 * DIR holds figures.mjs and readings.mjs. The environment gives the site and a
 * signed-in editor: BLOG_ORIGIN=https://… and BLOG_COOKIE='name=value'. The
 * cookie is only ever sent to that site and never printed. */
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The figures by the first eight characters of the article's number. */
export function figuresOf({ FIG, PLACES }, { READ }) {
  const parts = new Map(PLACES.flatMap(([name, ids]) => ids.map((id) => [id, name])));
  const reading = ([value, unit, note]) => ({ value: String(value), unit, note });
  const figures = new Map();
  for (const id of new Set([...parts.keys(), ...Object.keys(FIG), ...Object.keys(READ)])) {
    const drawn = FIG[id], read = READ[id] || {}, figure = {};
    if (parts.has(id)) figure.part = parts.get(id);
    if (drawn) {
      figure.layer = drawn.layer;
      figure.charts = drawn.charts.map((chart) => {
        const written = (number) => chart.show?.[number] ?? String(number);
        return {
          title: chart.title, unit: chart.unit,
          rows: chart.groups.flatMap((group) => group.rows).map(([name, value, role = 'main']) => ({ name, value: written(value), role })),
          ...(chart.line && { ref: { name: chart.line[0], value: written(chart.line[1]) } }),
        };
      });
    }
    if (read.read && !drawn) figure.read = read.read.map(reading);
    if (read.blank && !drawn) figure.blank = reading(read.blank);
    if (read.calc) figure.calc = read.calc.map((calc) => (Array.isArray(calc) ? { of: calc[0], text: calc[1] } : { text: calc }));
    figures.set(id, figure);
  }
  return figures;
}

/** The same rule the server applies: a figure only repeats its card. Returns
 * what is wrong, or nothing. The server's answer remains the one that counts. */
export function mistakes(figure, title, facts) {
  const plain = (text) => text.replace(/(\d),(?=\d{3})/g, '$1'), numbers = (text) => plain(text).match(/\d+(?:\.\d+)*(?:\/\d+)?/g) || [];
  const own = [title, facts.result, facts.cost, facts.conditions, facts.limits], has = new Set(own.flatMap(numbers).flatMap((number) => [number, ...number.split('/')]));
  const labels = [
    ...(figure.charts || []).flatMap((chart) => [chart.title, ...[...chart.rows, ...(chart.ref ? [chart.ref] : [])].flatMap((row) => [row.name, row.value])]),
    ...[...(figure.read || []), ...(figure.blank ? [figure.blank] : [])].flatMap((read) => [read.value, read.unit, read.note]),
    ...(figure.calc || []).map((calc) => calc.of || ''),
  ];
  return [
    ...labels.flatMap((label) => numbers(label).filter((number) => !has.has(number)).map((number) => `「${label}」里的 ${number} 不在卡片公开的文字里`)),
    ...(figure.calc || []).filter((calc) => !own.some((text) => text.includes(calc.text))).map((calc) => `「${calc.text}」不是卡片里的原句`),
  ];
}

async function main([directory, ...flags]) {
  const write = flags.includes('--write'), { BLOG_ORIGIN, BLOG_COOKIE } = process.env;
  if (!directory || !BLOG_ORIGIN || !BLOG_COOKIE) throw new Error('用法：BLOG_ORIGIN=… BLOG_COOKIE=… node scripts/import-field-charts.mjs 目录 [--write]');
  const { origin, protocol, hostname } = new URL(BLOG_ORIGIN);
  if (protocol !== 'https:' && hostname !== '127.0.0.1') throw new Error('BLOG_ORIGIN 要用 https。');
  const load = (name) => import(pathToFileURL(join(resolve(directory), name)));
  const figures = figuresOf(await load('figures.mjs'), await load('readings.mjs'));
  const ask = async (path, options = {}) => {
    const response = await fetch(origin + path, { redirect: 'error', ...options, headers: { Cookie: BLOG_COOKIE, Origin: origin, 'Content-Type': 'application/json' } });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${response.status} ${answer.message || answer.error?.message || answer.error || ''}`);
    return answer.data;
  };
  const { records } = await ask('/api/field');
  let good = 0, bad = 0;
  for (const [short, figure] of figures) {
    const record = records.find(({ id, shown }) => shown && id.startsWith(short));
    try {
      if (!record) throw new Error('没有公开的卡');
      const { title } = await ask(`/api/documents/${record.id}?view=published`), wrong = mistakes(figure, title, record.shown);
      if (wrong.length) throw new Error(wrong.join('；'));
      if (write) await ask(`/api/field/${record.id}/chart`, { method: 'PUT', body: JSON.stringify(figure) });
      good++;
    } catch (error) {
      bad++;
      console.log(`${short}　${error.message}`);
    }
  }
  console.log(`${write ? '写入' : '可以写入'} ${good} 张，不行的 ${bad} 张。${write || !good ? '' : '加 --write 才会写入。'}`);
  if (bad) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
