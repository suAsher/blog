import { announce, control, make } from '../../reader-kit/dom';
import { again, ago, allNotes, before, binned, bringBack, due, emptyBin, forget, isMember, items, join, joinNotes, names, passOver, push, role, state, takeIn, type Item, type Note } from './shelf';
import { exportAll, importFile } from './backup';

const all = <T extends HTMLElement>(what: string, within: ParentNode = document) => [...within.querySelectorAll<T>(what)];
type Entry = [string, Item];
type Titles = Record<string, [string, string]>;

const END = 97; // the last lines are often not scrolled to

/** How far a route or a chapter has been read. */
function fill() {
  const known = items(), read = (id: string) => Boolean(known[id]?.read);
  const short = new Set(Object.keys(known).filter(read).map((id) => id.slice(0, 8)));
  all('[data-route]').forEach((box) => {
    const ids = box.dataset.route!.split(' '), done = ids.filter(read).length;
    const meter = box.querySelector<HTMLElement>('.meter')!, go = box.querySelector<HTMLAnchorElement>('[data-first]')!, at = box.querySelector<HTMLElement>('.route-at')!;
    const steps = [...box.querySelector('template')!.content.querySelectorAll('a')], unit = box.querySelector('small')!.textContent!.trim().slice(-1);
    // Where one last was on this route. A step read to its end leads on to the
    // next one, whether it was ticked or not; ticking is what counts as read.
    const over = (id: string) => read(id) || (known[id]?.progress || 0) >= END, visited = ids.map((id, index) => ({ id, index, one: known[id] })).filter(({ one }) => one && (one.progress >= 5 || one.read)).sort((a, b) => b.one.at - a.one.at)[0];
    const place = !visited ? -1 : !over(visited.id) ? visited.index : ids.findIndex((id, index) => index > visited.index && !over(id)), to = place >= 0 ? place : ids.findIndex((id) => !over(id));
    meter.hidden = !done; (meter.firstElementChild as HTMLElement).style.width = `${(done / ids.length) * 100}%`;
    const now = visited && known[visited.id];
    at.textContent = [done ? `已读 ${done} / ${ids.length}` : '', now && !now.read ? `上次在第 ${visited.index + 1} ${unit}，${now.progress >= END ? '看到了文末' : `${now.progress}%`}` : ''].filter(Boolean).join('，');
    if (!visited) return;
    const next = Math.max(to, 0), part = known[ids[next]];
    go.textContent = to < 0 ? '再读一遍' : `接着第 ${next + 1} ${unit}`;
    go.href = steps[next].getAttribute('href')! + (to >= 0 && part?.progress && !over(ids[next]) ? '&resume=1' : '');
  });
  all('[data-shelf]').forEach((row) => {
    const ids = row.dataset.shelf!.split(' '), done = ids.filter((id) => short.has(id)).length, meter = row.querySelector<HTMLElement>('.meter')!;
    meter.hidden = !done; (meter.firstElementChild as HTMLElement).style.width = `${(done / ids.length) * 100}%`;
    row.querySelector('small')!.textContent = done ? `${done} / ${ids.length} 篇` : `${ids.length} 篇`;
  });
}
export function initRoutes() { fill(); addEventListener('asher:shelf', fill); void join(); }

/** The article as it was being read: by the same route, at the same heading. */
const address = (id: string, one: Item) => { const ask = new URLSearchParams({ ...(one.trail && one.by ? { trail: one.trail, step: one.by } : {}), ...(!one.read && one.progress ? { resume: '1' } : {}) }); return `/blog/${id}/${ask.size ? `?${ask}` : ''}`; };
const card = (id: string, one: Item, note: string) => {
  const link = make('a', 'go-on'), meter = make('span', 'meter'), bar = make('i');
  link.href = address(id, one);
  bar.style.width = `${one.progress}%`; meter.append(bar);
  link.append(make('small', '', note), make('b', '', one.title), ...(one.part && !one.read ? [make('span', 'go-part', `读到：${one.part}`)] : []), ...(one.trail ? [make('span', 'go-part', '沿专题路线读')] : []), meter);
  return link;
};
/** A visitor who has read all that is shown has nothing to go on with. */
const over = (one: Item) => one.cut !== undefined && one.progress >= one.cut - 1;
/** How far somebody is, in words that hold for a part of the text as well. */
const far = (one: Item) => (one.read ? '读过' : one.cut === 0 ? '需登录' : over(one) ? `试读读完，全文的 ${one.progress}%` : one.progress ? `${one.progress}%` : '');
const going = (known: Record<string, Item>) => (Object.entries(known) as Entry[]).filter(([, one]) => one.title && !one.read && one.progress >= 5 && one.progress < END && !over(one)).sort((a, b) => b[1].at - a[1].at);

/** The front page of somebody who has been here: where they stopped. */
export function initContinue(box: HTMLElement) {
  const show = () => {
    const open = going(items()).slice(0, 3);
    box.hidden = !open.length;
    if (!open.length) return;
    const head = make('header', 'h'), title = make('h2', '', '接着读'), more = make('a', '', '我的阅读'), row = make('div', 'go-row');
    more.href = '/blog/me/'; head.append(title, more);
    row.append(...open.map(([id, one]) => card(id, one, `${ago(one.at)}，${one.progress}%`)));
    box.replaceChildren(head, row);
  };
  show();
  addEventListener('asher:shelf', show);
  void join();
}

const DESK: [string, string][] = [['工作台', '/'], ['写作空间', '/manage/'], ['资料收件箱', '/inbox/'], ['学习路线', '/learn/'], ['研究专题', '/workspaces/'], ['我的书架', '/library/'], ['知识问答', '/ask/'], ['知识图谱', '/graph/'], ['实验室', '/lab/'], ['账号设置', '/account/']];

const WRITING = ['/', '/manage/', '/inbox/', '/workspaces/'];

export async function initMe(page: HTMLElement) {
  const body = page.querySelector<HTMLElement>('.me-body')!, where = page.querySelector<HTMLElement>('[data-where]')!;
  let titles: Titles = {}, inside = false, whole = false, keepOpen = false;
  const section = (title: string, note: string, ...rows: Node[]) => { const box = make('section'), head = make('header', 'h'); head.append(make('h2', '', title), ...(note ? [make('p', '', note)] : [])); box.append(head, ...rows); return box; };
  const row = (id: string, one: Item, note: string, ...tools: Node[]) => {
    const li = make('li'), link = make('a'), name = titles[id]?.[0] || one.title;
    link.href = address(id, one); link.append(make('span', '', name), make('small', '', [titles[id]?.[1], note].filter(Boolean).join('，')));
    li.append(link, ...tools);
    return li;
  };
  const noteRow = (id: string, one: Item | undefined, note: Note, ...tools: Node[]) => {
    const li = row(id, one || { title: titles[id]?.[0] || '', at: 0, progress: 0 }, note.gone ? `${ago(note.gone)}删除` : ago(note.at), ...tools), link = li.querySelector('a')!;
    // To the sentence itself, not to where the article was left.
    link.href = `/blog/${id}/#note-${note.id}`;
    li.prepend(make('blockquote', '', note.quote.exact.slice(0, 160)), ...(note.clash ? [make('p', 'clash-say', note.clash.gone ? '另一台设备上删除了，你又改过，点开选一种处理' : '在两台设备上都改过，点开选一个版本')] : []), ...(note.body ? [make('p', '', note.body)] : []));
    return li;
  };
  /* A long list that was opened stays open: while the page changes, after a reload,
     and when one comes back from an article, at the very row one had left by. */
  interface Left { all?: boolean; row?: string; top?: number; order?: string[] }
  const left = (history.state?.asherMe || {}) as Left;
  let wholeList = Boolean(left.all), back = left.row && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'back_forward' ? left : undefined;
  const remember = (part: Left) => history.replaceState({ ...history.state, asherMe: { ...(history.state?.asherMe || {}), ...part } }, '');
  // The article just read would jump to the top of the list. Whoever comes back finds the order they left.
  const orderOf = (from?: Left) => (from?.order ? new Map(from.order.map((id, at) => [id, at])) : undefined);
  let order = orderOf(back);
  const rank = (id: string) => order?.get(id.slice(0, 10)) ?? -1;
  let listed: string[] = [];
  if (back) history.scrollRestoration = 'manual';
  for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(kind, () => { back = undefined; }, { passive: true });
  body.addEventListener('click', (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]'), li = link?.closest<HTMLElement>('[data-row]');
    if (!link || !li) return;
    const now = { row: li.dataset.row, top: li.getBoundingClientRect().top, order: listed.map((id) => id.slice(0, 10)) };
    remember(now);
    // The browser may only put this page aside and show it again as it is.
    addEventListener('pageshow', (event) => { if (event.persisted) { order = orderOf(now); back = now; show(); } }, { once: true });
  }, { capture: true });
  const returnTo = () => {
    if (!back) return;
    const li = body.querySelector<HTMLElement>(`[data-row="${CSS.escape(back.row!)}"]`);
    if (li) { scrollBy({ top: li.getBoundingClientRect().top - back.top!, behavior: 'instant' }); li.querySelector('a')?.focus({ preventScroll: true }); }
  };
  let bin: { key: string; note: Note }[] = [];
  const fetchBin = async () => { try { bin = await binned(); show(); } catch { /* The marks themselves are there. */ } };
  const show = () => {
    // Articles only a signed-in reader may open are counted, not named, on a public page.
    const known = Object.fromEntries((Object.entries(items()) as Entry[]).filter(([id, one]) => titles[id] || !whole && one.title).map(([id, one]) => [id, { ...one, title: titles[id]?.[0] || one.title }])), rows = Object.entries(known) as Entry[];
    const other = whole ? (Object.entries(items()) as Entry[]).filter(([id, one]) => !titles[id] && (one.saved || one.read)).length : 0;
    const parts: HTMLElement[] = [], earlier = before(), { left: late, saving } = isMember() ? state() : { left: 0, saving: 'none' };
    if (late && saving !== 'sending') {
      const box = make('div', 'own-ask');
      box.append(make('p', '', `${navigator.onLine === false ? '断网了。' : ''}有 ${late} 项还没有存到账号，先留在这个浏览器里，联网后自动补存。`), control('再试一次', 'start', () => { void push().then((left) => announce(left ? '还是没有存上，请检查网络' : '都存到账号了')); }));
      parts.push(box);
    }
    if (earlier && inside) {
      const box = make('div', 'own-ask'), what = [earlier.read ? `读过 ${earlier.read} 篇` : '', earlier.saved ? `收藏 ${earlier.saved} 篇` : '', earlier.notes ? `批注 ${earlier.notes} 条` : ''].filter(Boolean).join('，');
      box.append(make('p', '', `登录之前，这个浏览器里留下过记录：${what}。是你的吗？`), control('并入我的账号', 'start', () => { void takeIn().then((left) => announce(left < 0 ? '没有并入，记录还在原处' : left ? '已并入，还有几项等联网后存上' : '已并入你的账号')); }), control('不是我的', '', passOver));
      parts.push(box);
    }
    if (inside) {
      const list = make('ul', 'desk-list');
      list.append(...DESK.filter(([, href]) => role !== 'reader' || !WRITING.includes(href)).map(([name, href]) => { const li = make('li'), link = make('a', '', name); link.href = href; li.append(link); return li; }));
      parts.push(section('工作台', role === 'reader' ? '同一个账号，另外几处入口' : '写作、复习卡、专题和实验在那里', list));
    }
    const open = going(known);
    if (open.length) { const box = make('div', 'go-row'); box.append(...open.slice(0, 6).map(([id, one]) => card(id, one, `${ago(one.at)}，${one.progress}%`))); parts.push(section('接着读', '', box)); }
    const old = due().filter(([id]) => known[id]);
    if (old.length) {
      const list = make('ul', 'own-list');
      list.append(...old.slice(0, 8).map(([id, one]) => row(id, one, `${ago(one.read!)}读过`, control('还记得', 'own-yes', () => { again(id, true); announce('过一阵再问你'); }), control('忘了', '', () => { again(id, false); location.assign(`/blog/${id}/`); }))));
      parts.push(section('该再看一眼', '读过几天的，还说得出要点吗', list));
    }
    const kept = rows.filter(([, one]) => one.saved).sort((a, b) => b[1].saved! - a[1].saved!);
    if (kept.length) { const list = make('ul', 'own-list'); list.append(...kept.map(([id, one]) => { const li = row(id, one, far(one) || '还没读'); li.dataset.row = `kept-${id}`; return li; })); parts.push(section('收藏', `${kept.length} 篇`, list)); }
    // A mark counts by itself, whether or not the article has a reading record.
    const noted = Object.entries(allNotes()).filter(([, list]) => Array.isArray(list) && list.length), marks = noted.filter(([id]) => known[id] || titles[id]);
    const elsewhere = whole ? noted.filter(([id]) => !titles[id]).reduce((sum, [, list]) => sum + list.length, 0) : 0;
    if (marks.length) {
      const list = make('ul', 'own-list is-notes');
      list.append(...marks.flatMap(([id, some]) => some.map((note) => { return noteRow(id, known[id], note); })));
      parts.push(section('批注', `${marks.reduce((sum, [, some]) => sum + some.length, 0)} 条`, list));
    }
    const thrown = bin.filter(({ key }) => titles[key]);
    if (thrown.length) {
      const box = make('details', 'own-bin'), list = make('ul', 'own-list is-notes');
      list.append(...thrown.map(({ key, note }) => { const li = noteRow(key, known[key], note, control('恢复', '', () => { void bringBack(key, note).then((back) => { announce(back ? '批注已恢复' : '没有恢复，请稍后再试'); void fetchBin(); }); })); li.querySelector('a')!.href = `/blog/${key}/`; return li; }));
      box.append(make('summary', '', `批注回收站，${thrown.length} 条`), make('p', 'q', '删除的批注保留 30 天。'), list, control('清空回收站', 'own-more', () => { if (confirm(`彻底删除回收站里的 ${bin.length} 条批注？清空后找不回来。`)) void emptyBin().then(fetchBin); }));
      box.open = keepOpen; box.addEventListener('toggle', () => { keepOpen = box.open; });
      parts.push(box);
    }
    const past = rows.sort((a, b) => (order ? rank(a[0]) - rank(b[0]) : 0) || b[1].at - a[1].at);
    listed = past.map(([id]) => id);
    if (past.length) {
      const list = make('ul', 'own-list'), shown = wholeList ? past : past.slice(0, 12), rest = past.length - shown.length;
      list.append(...shown.map(([id, one]) => { const li = row(id, one, [ago(one.at), far(one)].filter(Boolean).join('，')); li.dataset.row = `past-${id}`; return li; }));
      const box = section('看过的', `${past.length} 篇`, list);
      if (rest > 0) box.append(control(`再看 ${rest} 篇`, 'own-more', () => { const next = past[12][0]; wholeList = true; remember({ all: true }); show(); body.querySelector<HTMLElement>(`[data-row="past-${next}"] a`)?.focus({ preventScroll: true }); }));
      else if (past.length > 12) box.append(control('收起', 'own-more', () => { wholeList = false; remember({ all: false }); show(); }));
      parts.push(box);
    }
    if (!past.length && !kept.length && !marks.length && !elsewhere) { const box = make('div', 'none'), link = make('a', 'start', '找一篇来读'); link.href = document.querySelector("[data-cats]") ? "/blog/catalog/" : "/blog/"; box.append(make('p', '', '还没有记录。打开一篇文章，读到哪里、收藏了什么，都会出现在这里。'), link, control('从文件导入', 'own-more', () => void importFile())); parts.push(box); }
    else {
      const foot = make('p', 'own-foot');
      foot.append(control('导出全部学习数据', '', () => void exportAll()), control('导入', '', () => void importFile()), ...(other ? [make('span', '', `另有 ${other} 篇只在登录后的文章页能看。`)] : []), ...(elsewhere ? [make('span', '', `另有 ${elsewhere} 条批注写在登录后才能看的文章里，在「我的书架」能看到。`)] : []), isMember() ? make('span', '', '退出登录时，这台设备上的副本会清掉，账号里的留着。') : control('清空这台设备上的记录', '', () => { if (confirm('清空收藏、批注和阅读记录？清空后找不回来。')) { forget(); announce('已清空'); } }));
      parts.push(foot);
    }
    body.replaceChildren(...parts);
    returnTo();
  };
  show(); fill();
  addEventListener('asher:shelf', () => { show(); fill(); }); addEventListener('asher:saving', show);
  addEventListener('asher:pulse', () => void fetchBin()); // another device has deleted, restored or emptied
  if (isMember() && await join()) { inside = true; where.textContent = '已登录。读到哪里、收藏、已读和批注都存在你的账号里，和工作台的「我的书架」是同一份，换设备登录也在。'; void joinNotes().then(fetchBin); } else void fetchBin();
  try { titles = await names(); whole = true; } catch { /* The titles kept with the record do. */ }
  show(); fill();
}
