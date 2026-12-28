import { ApiError, requestJSON } from '../../lib/documents';
import { element } from '../shared';
import { cells, columns, count, line } from './charts';
import { initRings, type Chapter } from './rings';

interface Day { date: string; views: number; robots: number; members: number; requests: number; errors: number; missing: number; limited: number; refused: number; p50: number; p95: number }
interface Range { articles: { id: string; title: string; place: string; views: number }[]; opened: number; from: Record<string, number>; device: Record<string, number> }
interface Wide {
  since: string; days: Day[]; ranges: Record<string, Range>; chapters: Record<string, Chapter[]>; week: number[][];
  content: { public: number; published: number; draft: number; trash: number; chapters: number };
  growth: { date: string; count: number }[]; activity: { date: string; count: number }[]; streak: { current: number; longest: number };
  problems: Record<string, number>; accounts: number;
}
interface Machine { cpu: number[]; memory: number[]; load: number; cores: number; memTotal: number; disk: number; diskFree: number; service: number; serviceOf: number; tasks: number; started: string }
interface Happening { seq: number; at: string; kind: string; title?: string; article?: string; chapter?: string; status: number; ms: number; who: string }
interface Live { now: string; requests: number[]; views: number[]; errors: number[]; total: number; failed: number; p50: number; p95: number; events: Happening[]; machine: Machine; sessions: number }

const at = (id: string) => document.getElementById(id)!;
const board = at('board'), rings = initRings(at('rings-art') as HTMLCanvasElement, at('rings-row'), at('rings-name'));
let wide: Wide | undefined, live: Live | undefined, range = 7, seen = 0, failures = 0;

const day = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8))} 日`;
const bytes = (size: number) => (size >= 2 ** 30 ? `${(size / 2 ** 30).toFixed(1)} GB` : `${Math.round(size / 2 ** 20)} MB`);
const spell = (ms: number) => (ms < 1 ? '不到 1 毫秒' : ms >= 1000 ? `${(ms / 1000).toFixed(1)} 秒` : `${ms < 10 ? ms : Math.round(ms)} 毫秒`);
const figures = (host: HTMLElement, list: [string, string][]) => host.replaceChildren(...list.map(([name, value]) => { const pair = element('div'); pair.append(element('dt', '', name), element('dd', '', value)); return pair; }));
/** A plain number that runs up once, when the reader allows movement. */
function run(host: HTMLElement, to: number) {
  const from = Number(host.dataset.value || 0); host.dataset.value = String(to);
  if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { host.textContent = count(to); return; }
  const begun = performance.now();
  const step = (now: number) => { const part = Math.min(1, (now - begun) / 700); host.textContent = count(Math.round(from + (to - from) * (1 - (1 - part) ** 3))); if (part < 1 && host.dataset.value === String(to)) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function bars(host: HTMLElement, values: Record<string, number>, order: string[]) {
  const total = Object.values(values).reduce((sum, value) => sum + value, 0);
  host.replaceChildren(...order.map((name) => {
    const value = values[name] || 0, row = element('div', 'bar'), track = element('span', 'bar-track'), fill = element('i');
    fill.style.width = `${total ? value / total * 100 : 0}%`; track.append(fill);
    row.append(element('span', '', name), track, element('b', '', count(value)));
    return row;
  }));
}

function drawViews() {
  if (!wide) return;
  const { days, since } = wide, start = since.slice(0, 10), now = days.slice(-range), before = days.slice(-2 * range, -range);
  const sum = (list: Day[], key: 'views' | 'robots' | 'members') => list.reduce((total, item) => total + item[key], 0), views = sum(now, 'views'), past = sum(before, 'views');
  run(at('views-number'), views);
  const note = at('views-note'), full = Boolean(start) && before[0]?.date > start;
  note.textContent = !start ? '等第一位访客，之后从这里开始累计。'
    : full && past ? `比前${range === 1 ? '一天' : ` ${range} 天`}${views >= past ? '多' : '少'} ${Math.abs(Math.round((views - past) / past * 100))}%。`
      : `${day(start)}开始记录。`;
  note.append(` 爬虫 ${count(sum(now, 'robots'))} 次，登录后 ${count(sum(now, 'members'))} 次。`);
  const part = wide.ranges[range];
  bars(at('views-from'), part.from, ['直接打开', '站内', '搜索引擎', '其他网站']);
  bars(at('views-device'), part.device, ['电脑', '手机', '平板']);
  rings.show(wide.chapters[range] || [], range);
  const word = range === 1 ? '今天' : `最近 ${range} 天`;
  at('top-note').textContent = part.opened ? `${word}，共有 ${count(part.opened)} 篇被打开过` : `${word}还没有访客打开文章`;
  const most = part.articles[0]?.views || 1;
  at('top-list').replaceChildren(...part.articles.map((article) => {
    const row = element('li'), link = element('a', '', article.title), line = element('span', 'bar-track'), fill = element('i');
    link.href = `/blog/${article.id}/`; link.title = article.place ? `${article.title} · ${article.place}` : article.title; fill.style.width = `${article.views / most * 100}%`; line.append(fill);
    row.append(link, element('b', '', count(article.views)), line);
    return row;
  }));
}

function drawWide() {
  if (!wide) return;
  drawViews();
  const { days, since, week, growth, activity, streak } = wide, last = days.slice(-30), start = since.slice(0, 10), from = start ? Math.max(0, last.findIndex((item) => item.date >= start)) : last.length;
  at('trend-note').textContent = '最近 30 天';
  columns(at('trend-chart'), { values: last.map((item) => item.views), label: (index) => day(last[index].date), name: '最近 30 天每天的访客阅读', unit: '次', height: 280, from, marks: [[0, day(last[0].date)], [14, day(last[14].date)], [29, '今天']] });
  const names = ['一', '二', '三', '四', '五', '六', '日'];
  cells(at('week-chart'), { rows: week, name: '最近四周按星期和小时合计的访客阅读', label: (row, hour, value) => `周${names[row]} ${hour}:00–${hour + 1}:00　${count(value)} 次`, side: names.map((name) => `周${name}`), top: [0, 6, 12, 18].map((hour) => [hour, `${hour} 点`]), side_width: 36, tall: 24 });

  const kept = wide.content;
  figures(at('content-figures'), [['公开', count(kept.public)], ['仅成员', count(kept.published - kept.public)], ['草稿', count(kept.draft)], ['章', count(kept.chapters)]]);
  let total = 0;
  const points = growth.map((item) => ({ label: day(item.date), value: total += item.count }));
  if (points.length > 1) line(at('growth-chart'), { points, name: '已发布文章累计', unit: '篇', height: 190, marks: [[0, points[0].label], [points.length - 1, points.at(-1)!.label]] });
  else at('growth-chart').replaceChildren(element('p', 'tile-note', points.length ? `${points[0].label}发布了 ${points[0].value} 篇，再有一天就能画出曲线。` : '还没有发布文章。'));

  const first = (new Date(`${activity[0].date}T00:00:00Z`).getUTCDay() + 6) % 7, across = Math.ceil((first + activity.length) / 7);
  const rows: (number | undefined)[][] = Array.from({ length: 7 }, () => Array<number | undefined>(across).fill(undefined)), months: [number, string][] = [];
  activity.forEach((item, index) => {
    const place = first + index, column = Math.floor(place / 7);
    rows[place % 7][column] = item.count;
    if (item.date.endsWith('-01') && column < across - 1) months.push([column, `${Number(item.date.slice(5, 7))} 月`]);
  });
  cells(at('year-chart'), { rows, name: '最近一年每天写过的文章数', label: (row, column, value) => `${day(activity[column * 7 + row - first].date)}　动过 ${count(value)} 篇`, side: ['一', '', '三', '', '五', '', ''], top: months, side_width: 24, tall: 15 });
  at('year-note').textContent = `颜色越亮，那天写过或改过的文章越多。连续写作 ${streak.current} 天，最长 ${streak.longest} 天。`;

  const table = element('table'), head = element('tr'), titles = ['日期', '访客阅读', '爬虫', '登录后', '全部请求', '出错', '找不到', '被限流', '登录失败', '一般耗时', '较慢耗时'];
  head.append(...titles.map((title) => element('th', '', title)));
  table.append(head, ...last.slice(from).reverse().map((item) => {
    const row = element('tr');
    row.append(...[item.date, ...[item.views, item.robots, item.members, item.requests, item.errors, item.missing, item.limited, item.refused].map(count), spell(item.p50), spell(item.p95)].map((value) => element('td', '', value)));
    return row;
  }));
  at('board-table').replaceChildren(table);
  drawChecks();
}

const words: Record<string, string> = { 文章: '打开文章', 首页与列表: '看首页或列表', 技术目录: '翻技术目录', 工程现场: '看工程现场', 登录后页面: '打开工作台页面', 登录: '登录请求', 接口: '接口请求', 图片: '读取图片', 订阅与收录: '读取订阅或收录', 其他: '其他请求' };
function drawEvents(fresh: Happening[]) {
  const list = at('now-events');
  if (fresh.length) list.querySelector('.is-empty')?.remove();
  for (const item of fresh) {
    const row = element('li', item.status >= 400 ? 'is-bad' : ''), what = element('span', 'event-what', item.title ? `《${item.title}》` : words[item.kind] || item.kind);
    row.append(element('time', '', new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false })), element('em', '', item.who), what, element('small', '', item.status >= 400 ? `状态 ${item.status}` : spell(item.ms)));
    if (seen) row.classList.add('is-new');
    list.prepend(row);
    if (item.chapter && seen) rings.pulse(item.chapter);
  }
  while (list.children.length > 8) list.lastElementChild!.remove();
  if (!list.children.length) list.append(element('li', 'is-empty', '安静，还没有人来。'));
  seen = Math.max(seen, ...fresh.map((item) => item.seq));
}

type Level = 'good' | 'warning' | 'critical';
const marks: Record<Level, string> = { good: '✓', warning: '!', critical: '✕' };
function checks(): [Level, string][] {
  if (!live || !wide) return [];
  const { machine } = live, today = wide.days.at(-1)!, last = (list: number[]) => list.at(-1) ?? -1, out: [Level, string][] = [];
  out.push(live.failed ? ['critical', `近一小时有 ${live.failed} 个请求出错`] : ['good', '近一小时没有出错']);
  out.push(live.p95 > 1000 ? ['warning', `响应变慢，较慢的请求要 ${spell(live.p95)}`] : ['good', '响应速度正常']);
  if (machine.disk >= 0) out.push(machine.disk >= 93 ? ['critical', `磁盘只剩 ${bytes(machine.diskFree)}`] : machine.disk >= 85 ? ['warning', `磁盘用了 ${machine.disk}%，剩 ${bytes(machine.diskFree)}`] : ['good', `磁盘还剩 ${bytes(machine.diskFree)}`]);
  if (last(machine.memory) >= 0) out.push(last(machine.memory) >= 90 ? ['warning', `内存用了 ${last(machine.memory)}%`] : ['good', '内存够用']);
  out.push(today.refused >= 10 ? ['warning', `今天有 ${today.refused} 次登录失败`] : ['good', today.refused ? `今天有 ${today.refused} 次登录失败` : '今天没有登录失败']);
  if (today.limited) out.push(['warning', `今天有 ${today.limited} 个请求被限流`]);
  const problems = Object.entries(wide.problems);
  if (!problems.length) out.push(['good', '目录没有问题']);
  for (const [kind, many] of problems) out.push(['warning', kind === '没有归类' ? `有 ${many} 篇文章没有归到任何一章` : `目录：${kind} ${many} 处`]);
  return out;
}
function state(level: Level | 'lost', text: string) {
  const host = at('board-state');
  if (host.dataset.level === level && host.lastElementChild!.textContent === text) return;
  host.dataset.level = level; host.lastElementChild!.textContent = text;
}
function drawChecks() {
  const list = checks(), bad = list.filter(([level]) => level !== 'good');
  if (!list.length) return;
  const row = ([level, text]: [Level, string]) => { const item = element('li', `is-${level}`), icon = element('i', '', marks[level]); icon.setAttribute('aria-hidden', 'true'); item.append(icon, element('span', '', text)); return item; };
  at('safe-list').replaceChildren(...[...bad, ...list.filter(([level]) => level === 'good')].map(row));
  state(bad.some(([level]) => level === 'critical') ? 'critical' : bad.length ? 'warning' : 'good', bad.length ? `${bad.length} 处需要留意` : '一切正常');
}

function drawMachine(machine: Machine) {
  const last = (list: number[]) => list.at(-1) ?? -1;
  const rows: [string, number, string, number[]?][] = [
    ['处理器', last(machine.cpu), machine.load >= 0 ? `负载 ${machine.load}，${machine.cores} 核` : '这台机器读不到', machine.cpu],
    ['内存', last(machine.memory), machine.memTotal ? `共 ${bytes(machine.memTotal)}` : '这台机器读不到', machine.memory],
    ['磁盘', machine.disk, machine.disk >= 0 ? `剩 ${bytes(machine.diskFree)}` : '读不到'],
    ['博客服务', machine.service > 0 && machine.serviceOf > 0 ? Math.round(machine.service / machine.serviceOf * 100) : -1, machine.service > 0 ? `${bytes(machine.service)}，上限 ${bytes(machine.serviceOf)}` : '这台机器读不到'],
  ];
  at('machine').replaceChildren(...rows.map(([name, value, note, past]) => {
    const row = element('div', `meter${value >= 93 ? ' is-critical' : value >= 85 ? ' is-warning' : ''}`), track = element('span', 'bar-track'), fill = element('i');
    fill.style.width = `${Math.max(0, value)}%`; track.append(fill);
    row.append(element('span', '', name), element('b', '', value < 0 ? '–' : `${value}%`), track, element('small', '', note));
    if (past && past.length > 1) row.append(spark(past));
    return row;
  }));
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(machine.started)) / 60000)), hours = Math.floor(minutes / 60);
  at('board-up').textContent = `已运行 ${hours >= 24 ? `${Math.floor(hours / 24)} 天 ${hours % 24} 小时` : hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分钟`}`;
}
function spark(values: number[]) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  node.setAttribute('viewBox', '0 0 100 24'); node.setAttribute('preserveAspectRatio', 'none'); node.setAttribute('class', 'spark'); node.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', values.map((value, index) => `${index ? 'L' : 'M'}${(index / (values.length - 1) * 100).toFixed(1)} ${(23 - value / 100 * 22).toFixed(1)}`).join(''));
  node.append(path);
  return node;
}

function drawLive() {
  if (!live) return;
  figures(at('now-figures'), [['近一小时请求', count(live.total)], ['一般耗时', live.total ? spell(live.p50) : '–'], ['较慢的 5% 超过', live.total ? spell(live.p95) : '–'], ['登录中的设备', count(live.sessions)]]);
  const now = Date.parse(live.now);
  columns(at('now-chart'), { values: live.requests, bad: live.errors, label: (index) => new Date(now - (59 - index) * 60000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), name: '近一小时每分钟的请求', unit: '个请求', height: 120, marks: [[0, '一小时前'], [30, '半小时前'], [59, '现在']] });
  drawEvents(live.events); drawMachine(live.machine); drawChecks();
}

async function ask(what: 'live' | 'wide') {
  try {
    if (what === 'live') { live = await requestJSON<Live>(`/api/board/live?after=${seen}`); drawLive(); }
    else { wide = await requestJSON<Wide>('/api/board'); drawWide(); }
    failures = 0; board.removeAttribute('aria-busy');
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) { state('lost', '只有管理员能看大盘'); clearInterval(slow); clearInterval(fast); return; }
    // One lost answer is no outage.
    if (++failures > 1) state('lost', '连接中断，正在重试');
  }
}
const fast = setInterval(() => { if (!document.hidden) void ask('live'); }, 5000), slow = setInterval(() => { if (!document.hidden) void ask('wide'); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { void ask('live'); void ask('wide'); } });
void ask('wide').then(() => ask('live'));

const clock = () => { const now = new Date(), node = at('board-clock') as HTMLTimeElement; node.textContent = now.toLocaleTimeString('zh-CN', { hour12: false }); node.dateTime = now.toISOString(); };
clock(); setInterval(clock, 1000);
document.querySelectorAll<HTMLButtonElement>('[data-range]').forEach((button) => button.addEventListener('click', () => {
  range = Number(button.dataset.range);
  document.querySelectorAll('[data-range]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
  drawViews();
}));
const full = at('board-full') as HTMLButtonElement;
full.hidden = !document.fullscreenEnabled;
full.addEventListener('click', () => void (document.fullscreenElement ? document.exitFullscreen() : board.requestFullscreen()));
document.addEventListener('fullscreenchange', () => { full.textContent = document.fullscreenElement ? '退出全屏' : '全屏'; });
let width = innerWidth, turning = 0;
addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; clearTimeout(turning); turning = window.setTimeout(() => { drawWide(); if (live) { live.events = []; drawLive(); } }, 150); });
