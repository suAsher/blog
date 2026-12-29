import { ApiError, requestJSON } from '../lib/documents';
import { control, make } from '../reader-kit/dom';
import { initLevels } from '../reader-kit/levels';
import { initSearch, initTree } from '../reader-kit/nav';
import { markRecent, rememberChoice } from '../reader-kit/recent';
import { restoreScroll, showCategory } from './category';

interface Page { title: string; body: string; results: string; side: string }
const shell = document.getElementById('catalog')!, page = document.getElementById('catalog-page')!, side = document.getElementById('catalog-side')!;
const load = (params: URLSearchParams, signal?: AbortSignal) => requestJSON<Page>(`/api/catalog/page?${params}`, { signal });

rememberChoice(page);
async function show() {
  try {
    const answer = await load(new URLSearchParams(location.search));
    document.title = `${answer.title} · asher 知识空间`;
    showCategory(page, answer.body);
    initLevels();
    side.innerHTML = answer.side;
    const chapter = Boolean(page.querySelector('.split'));
    shell.classList.toggle('is-whole', chapter);
    shell.classList.toggle('is-levels', !answer.side && !chapter);
    const tree = side.querySelector<HTMLElement>('.cat-tree');
    if (tree) initTree(tree);
    initSearch(page, (search) => `/catalog/${search}`, async (search, signal) => (await load(new URLSearchParams(search), signal)).results);
    restoreScroll();
    markRecent(page);
  } catch (error) {
    const missing = error instanceof ApiError && error.status === 404;
    const back = make('a', 'cat-start', missing ? '全部章节' : '到文章列表'); back.href = missing ? '/catalog/' : '/articles/';
    page.replaceChildren(make('h1', '', '技术目录'), make('p', 'cat-lead', error instanceof ApiError ? error.message : '目录暂时无法读取。'),
      ...(missing ? [] : [control('重试', 'cat-start', () => void show()), ' ']), back);
  } finally { shell.removeAttribute('aria-busy'); }
}
void show();

interface Check {
  counts: { Chapters: number; Sections: number; Texts: number; Tools: number; Jumps: number; Trails: number };
  problems: { kind: string; text: string; id: string }[]; edited: string; changed: number;
  changes: { id: string; title: string; before: string; after: string }[]; usage: { name: string; week: number; month: number }[];
}
const run = document.querySelector<HTMLButtonElement>('#catalog-check-run'), result = document.getElementById('catalog-check-result');
run?.addEventListener('click', () => {
  if (!result) return;
  run.disabled = true; result.textContent = '正在检查，约需几秒…';
  void requestJSON<Check>('/api/catalog/check').then((check) => {
    const link = (id: string, label: string) => { const node = make('a', '', label); node.href = `/manage/?id=${id}`; return node; };
    const parts: Node[] = [make('p', '', `访客看到 ${check.counts.Chapters} 章、${check.counts.Sections} 个小节、${check.counts.Texts} 篇文章、${check.counts.Jumps} 个知识点、${check.counts.Trails} 条路线。`)];
    // A guide the index leaves out does no harm: it may belong to a learning path.
    const spare = check.problems.filter((item) => item.kind.startsWith('没有用到的导读')), problems = check.problems.filter((item) => !spare.includes(item));
    parts.push(make('h2', '', problems.length ? `需要看一下的 ${problems.length} 处` : '没有发现问题'));
    const list = make('ul');
    for (const item of problems.slice(0, 100)) { const row = make('li', '', `${item.kind}：${item.text} `); if (item.id) row.append(link(item.id, '打开文章')); list.append(row); }
    parts.push(list);
    if (spare.length) {
      const note = make('p', 'cat-size', `另有 ${spare.length} 份导读没有列进总索引，不参与归类，也不影响阅读：`);
      spare.forEach((item, index) => note.append(index ? '、' : '', link(item.id, item.text.replace(/^第 (\S+) 章.*$/, '技术目录 $1'))));
      parts.push(note);
    }
    if (check.edited) {
      parts.push(make('h2', '', `发布正在改的导读后，${check.changed} 篇文章的位置或上下篇会变`), make('p', 'cat-size', `有未发布修改的：${check.edited}`));
      const changes = make('ul');
      for (const item of check.changes) changes.append(make('li', '', `《${item.title}》 现在：${item.before}。发布后：${item.after}。`));
      parts.push(changes);
    }
    if (check.usage.length) {
      const table = make('table'), head = make('tr'); head.append(make('th', '', '公开页面'), make('th', '', '近 7 天'), make('th', '', '近 30 天')); table.append(head);
      for (const row of check.usage) { const line = make('tr'); line.append(make('td', '', row.name), make('td', '', String(row.week)), make('td', '', String(row.month))); table.append(line); }
      parts.push(make('h2', '', '匿名使用次数'), make('p', 'cat-size', '只累计次数，不记录访客、搜索词和看了哪一篇；已排除常见爬虫。'), table);
    }
    result.replaceChildren(...parts);
  }).catch((error) => { result.textContent = error instanceof ApiError ? error.message : '检查没有完成，请重试。'; }).finally(() => { run.disabled = false; });
});
