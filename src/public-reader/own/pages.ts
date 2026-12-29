import { announce, control, make } from '../../reader-kit/dom';
import { again, ago, allNotes, due, forget, isMember, items, join, type Item } from './shelf';

const all = <T extends HTMLElement>(what: string, within: ParentNode = document) => [...within.querySelectorAll<T>(what)];
type Entry = [string, Item];
type Titles = Record<string, [string, string]>;

/** How far a route or a chapter has been read. */
function fill() {
  const known = items(), read = (id: string) => Boolean(known[id]?.read);
  const short = new Set(Object.keys(known).filter(read).map((id) => id.slice(0, 8)));
  all('[data-route]').forEach((box) => {
    const ids = box.dataset.route!.split(' '), done = ids.filter(read).length, next = ids.findIndex((id) => !read(id));
    const meter = box.querySelector<HTMLElement>('.meter')!, go = box.querySelector<HTMLAnchorElement>('[data-first]')!, at = box.querySelector<HTMLElement>('.route-at')!;
    const steps = [...box.querySelector('template')!.content.querySelectorAll('a')], begun = done > 0 || ids.some((id) => known[id]);
    meter.hidden = !done; (meter.firstElementChild as HTMLElement).style.width = `${(done / ids.length) * 100}%`;
    at.textContent = done ? `读过 ${done} / ${ids.length}` : '';
    if (!begun) return;
    go.textContent = next < 0 ? '再读一遍' : `接着第 ${next + 1} ${box.querySelector('small')!.textContent!.trim().slice(-1)}`;
    go.href = steps[Math.max(next, 0)].getAttribute('href')!;
  });
  all('[data-shelf]').forEach((row) => {
    const ids = row.dataset.shelf!.split(' '), done = ids.filter((id) => short.has(id)).length, meter = row.querySelector<HTMLElement>('.meter')!;
    meter.hidden = !done; (meter.firstElementChild as HTMLElement).style.width = `${(done / ids.length) * 100}%`;
    row.querySelector('small')!.textContent = done ? `${done} / ${ids.length} 篇` : `${ids.length} 篇`;
  });
}
export function initRoutes() { fill(); addEventListener('asher:shelf', fill); void join(); }

const card = (id: string, one: Item, note: string) => {
  const link = make('a', 'go-on'), meter = make('span', 'meter'), bar = make('i');
  link.href = `/blog/${id}/${one.slug && !one.read ? `#${one.slug}` : ''}`;
  bar.style.width = `${one.progress}%`; meter.append(bar);
  link.append(make('small', '', note), make('b', '', one.title), ...(one.part && !one.read ? [make('span', 'go-part', `读到：${one.part}`)] : []), meter);
  return link;
};
const going = (known: Record<string, Item>) => (Object.entries(known) as Entry[]).filter(([, one]) => one.title && !one.read && one.progress >= 5 && one.progress < 97).sort((a, b) => b[1].at - a[1].at);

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
}

const DESK: [string, string][] = [['工作台', '/'], ['写作空间', '/manage/'], ['资料收件箱', '/inbox/'], ['学习路线', '/learn/'], ['研究专题', '/workspaces/'], ['我的书架', '/library/'], ['知识问答', '/ask/'], ['知识图谱', '/graph/'], ['实验室', '/lab/'], ['账号设置', '/account/']];

export async function initMe(page: HTMLElement) {
  const body = page.querySelector<HTMLElement>('.me-body')!, where = page.querySelector<HTMLElement>('[data-where]')!;
  let titles: Titles = {}, inside = false, whole = false;
  const section = (title: string, note: string, ...rows: Node[]) => { const box = make('section'), head = make('header', 'h'); head.append(make('h2', '', title), ...(note ? [make('p', '', note)] : [])); box.append(head, ...rows); return box; };
  const row = (id: string, one: Item, note: string, ...tools: Node[]) => {
    const li = make('li'), link = make('a'), name = titles[id]?.[0] || one.title;
    link.href = `/blog/${id}/`; link.append(make('span', '', name), make('small', '', [titles[id]?.[1], note].filter(Boolean).join('，')));
    li.append(link, ...tools);
    return li;
  };
  const show = () => {
    // Articles only a signed-in reader may open are counted, not named, on a public page.
    const known = Object.fromEntries((Object.entries(items()) as Entry[]).filter(([id, one]) => titles[id] || !whole && one.title)), rows = Object.entries(known) as Entry[];
    const other = whole ? (Object.entries(items()) as Entry[]).filter(([id, one]) => !titles[id] && (one.saved || one.read)).length : 0;
    const parts: HTMLElement[] = [];
    if (inside) {
      const list = make('ul', 'desk-list');
      list.append(...DESK.map(([name, href]) => { const li = make('li'), link = make('a', '', name); link.href = href; li.append(link); return li; }));
      parts.push(section('个人空间', '写作、复习卡、专题和实验在那里', list));
    }
    const open = going(known);
    if (open.length) { const box = make('div', 'go-row'); box.append(...open.slice(0, 6).map(([id, one]) => card(id, { ...one, title: titles[id]?.[0] || one.title }, `${ago(one.at)}，${one.progress}%`))); parts.push(section('接着读', '', box)); }
    const old = due().filter(([id]) => known[id]);
    if (old.length) {
      const list = make('ul', 'own-list');
      list.append(...old.slice(0, 8).map(([id, one]) => row(id, one, `${ago(one.read!)}读过`, control('还记得', 'own-yes', () => { again(id, true); announce('过一阵再问你'); }), control('忘了', '', () => { again(id, false); location.assign(`/blog/${id}/`); }))));
      parts.push(section('该再看一眼', '读过几天的，还说得出要点吗', list));
    }
    const kept = rows.filter(([, one]) => one.saved).sort((a, b) => b[1].saved! - a[1].saved!);
    if (kept.length) { const list = make('ul', 'own-list'); list.append(...kept.map(([id, one]) => row(id, one, one.read ? '读过' : one.progress ? `${one.progress}%` : '还没读'))); parts.push(section('收藏', `${kept.length} 篇`, list)); }
    const marks = Object.entries(allNotes()).filter(([id, list]) => known[id] && Array.isArray(list) && list.length);
    if (marks.length) {
      const list = make('ul', 'own-list is-notes');
      list.append(...marks.flatMap(([id, some]) => some.map((note) => { const li = row(id, known[id], ''); li.prepend(make('blockquote', '', note.quote.exact.slice(0, 160)), ...(note.body ? [make('p', '', note.body)] : [])); return li; })));
      parts.push(section('批注', `${marks.reduce((sum, [, some]) => sum + some.length, 0)} 条`, list));
    }
    const past = rows.sort((a, b) => b[1].at - a[1].at);
    if (past.length) {
      const list = make('ul', 'own-list'), rest = past.slice(12);
      list.append(...past.slice(0, 12).map(([id, one]) => row(id, one, `${ago(one.at)}${one.read ? '，读过' : one.progress ? `，${one.progress}%` : ''}`)));
      const box = section('看过的', `${past.length} 篇`, list);
      if (rest.length) { const more: HTMLButtonElement = control(`再看 ${rest.length} 篇`, 'own-more', () => { list.append(...rest.map(([id, one]) => row(id, one, ago(one.at)))); more.remove(); }); box.append(more); }
      parts.push(box);
    }
    if (!past.length && !kept.length) { const box = make('div', 'none'), link = make('a', 'start', '找一篇来读'); link.href = document.querySelector("[data-cats]") ? "/blog/catalog/" : "/blog/"; box.append(make('p', '', '还没有记录。打开一篇文章，读到哪里、收藏了什么，都会出现在这里。'), link); parts.push(box); }
    else {
      const foot = make('p', 'own-foot');
      foot.append(...(other ? [make('span', '', `另有 ${other} 篇只在个人空间里能看。`)] : []), control('清空这台设备上的记录', '', () => { if (confirm(inside ? '清空这台设备上的阅读记录？个人空间里的不受影响。' : '清空收藏、批注和阅读记录？清空后找不回来。')) { forget(); announce('已清空'); } }));
      parts.push(foot);
    }
    body.replaceChildren(...parts);
  };
  show(); fill();
  addEventListener('asher:shelf', () => { show(); fill(); });
  if (isMember() && await join()) { inside = true; where.textContent = '已经和你的个人空间接上：收藏、已读、进度和批注两边一样。'; }
  try { titles = await (await fetch('/blog/me/titles.json')).json(); whole = true; } catch { /* The titles kept with the record do. */ }
  show(); fill();
}
