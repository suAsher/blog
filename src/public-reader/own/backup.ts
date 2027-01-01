import { control, make } from '../../reader-kit/dom';
import { allNotes, isMember, items, join, joinNotes, names, state, takeOver, type Item, type Note } from './shelf';

/** Everything somebody has gathered by reading, in one file, and the way back.
 * Before anything is taken in, the reader sees what is new, what is there
 * already and what differs, and decides about the last. */
interface Article { id: string; title: string; bookmarked: boolean; read: boolean; progress: number; lastVisit: string; review?: { step: number; dueAt: string }; place?: Record<string, unknown> }
interface Mark { articleId: string; title: string; quote: Note['quote']; body: string; updatedAt: string;
  /** What another device has made of it, as long as the reader has not decided. */
  conflict?: { body: string; updatedAt: string; deleted?: true } }
interface Practice { pathId: string; path: string; chapterId: string; chapter: string; done: boolean }
interface Data { kind: string; version: number; exportedAt: string; articles: Article[]; notes: Mark[]; practice: Practice[] }
export type Choice = 'both' | 'file' | 'keep';

const say = (text: string) => { const box = document.getElementById('toast'); if (box) { box.textContent = text; box.classList.add('visible'); setTimeout(() => box.classList.remove('visible'), 4000); } else void import('../../reader-kit/dom').then(({ announce }) => announce(text)); };
const PLACE = ['slug', 'part', 'trail', 'by', 'block', 'mark', 'into', 'share', 'pt', 'cut'] as const;
const routes = async () => {
  if (!isMember()) return [];
  const answer = await fetch('/api/learning-paths', { credentials: 'same-origin' });
  if (!answer.ok) throw new Error(String(answer.status));
  return ((await answer.json()).data.paths as { id: string; title: string; chapters: { id: string; title: string; exercise?: string; practiced?: boolean }[] }[]).flatMap((path) => path.chapters.filter((one) => one.exercise).map((one) => ({ pathId: path.id, path: path.title, chapterId: one.id, chapter: one.title, done: Boolean(one.practiced) })));
};

export async function gather(): Promise<Data> {
  if (isMember()) { if (!(await join())) throw new Error('offline'); await joinNotes(); }
  const titles = await names().catch(() => ({}) as Record<string, [string, string]>), name = (id: string, one?: Item) => one?.title || titles[id]?.[0] || '';
  return {
    kind: 'asher-learning-data', version: 2, exportedAt: new Date().toISOString(),
    articles: Object.entries(items()).map(([id, one]) => {
      const place = Object.fromEntries(PLACE.filter((key) => one[key] !== undefined).map((key) => [key, one[key]]));
      return { id, title: name(id, one), bookmarked: Boolean(one.saved), read: Boolean(one.read), progress: one.progress, lastVisit: new Date(one.at || 0).toISOString(), ...(one.due ? { review: { step: one.step || 0, dueAt: new Date(one.due).toISOString() } } : {}), ...(Object.keys(place).length ? { place } : {}) };
    }),
    notes: Object.entries(allNotes()).flatMap(([id, list]) => list.map((note) => ({ articleId: id, title: name(id, items()[id]), quote: note.quote, body: note.body, updatedAt: new Date(note.at || 0).toISOString(), ...(note.clash ? { conflict: { body: note.clash.body, updatedAt: new Date(note.clash.at || 0).toISOString(), ...(note.clash.gone ? { deleted: true as const } : {}) } } : {}) }))),
    practice: (await routes()).filter((one) => one.done),
  };
}
export async function exportAll() {
  try {
    const data = await gather(), url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), link = make('a');
    link.href = url; link.download = `asher-learning-data-${new Date().toISOString().slice(0, 10)}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const two = data.notes.filter((one) => one.conflict).length, { left } = isMember() ? state() : { left: 0 };
    say([`已导出：${data.articles.length} 篇阅读记录，${data.notes.length} 条批注，${data.practice.length} 项实践`, two ? `其中 ${two} 条批注有两个版本还没选，两个都在文件里` : '', left ? `${left} 项还没存到账号，也在文件里` : ''].filter(Boolean).join('。'));
  } catch { say('没有导出：暂时读不到账号里的记录，请联网后再试'); }
}

const id = /^[0-9a-f]{32}$/, text = (value: unknown, most: number) => (typeof value === 'string' ? value.slice(0, most) : '');
const time = (value: unknown) => { const at = Date.parse(String(value)); return Number.isFinite(at) && at > 0 ? Math.min(at, Date.now()) : Date.now(); };
/** Reads a file of either kind. Whatever does not fit is left out and counted. */
export function parse(raw: string): { articles: Map<string, Item>; notes: { key: string; note: Note }[]; practice: Practice[]; odd: number; two: number } {
  const data = JSON.parse(raw) as Partial<Data> & { entries?: Record<string, { bookmarked?: unknown; read?: unknown; progress?: unknown; updatedAt?: unknown }> };
  const articles = new Map<string, Item>(), notes: { key: string; note: Note }[] = [], practice: Practice[] = [];
  let odd = 0, two = 0;
  const add = (key: string, title: string, one: { bookmarked?: unknown; read?: unknown; progress?: unknown }, at: number, place: Record<string, unknown> = {}) => {
    if (!id.test(key) || typeof one.progress !== 'number' || !(one.progress >= 0 && one.progress <= 100)) { odd++; return; }
    const item: Item = { title, at, progress: Math.round(one.progress), ...(one.bookmarked === true ? { saved: at } : {}), ...(one.read === true ? { read: at } : {}) };
    for (const key of ['slug', 'part', 'trail', 'by', 'mark'] as const) if (typeof place[key] === 'string') item[key] = text(place[key], key === 'slug' ? 300 : 80);
    for (const key of ['block', 'into', 'share', 'pt'] as const) { const value = place[key]; if (typeof value === 'number' && value >= (key === 'into' ? -1 : 0) && (key === 'block' || key === 'pt' ? Number.isInteger(value) : value <= 1)) item[key] = value; }
    if (Number.isInteger(place.cut) && (place.cut as number) >= 0 && (place.cut as number) <= 100) item.cut = place.cut as number;
    articles.set(key, item);
  };
  if (data.kind === 'asher-learning-data' && data.version === 2 && Array.isArray(data.articles)) {
    for (const one of data.articles) add(one?.id, text(one?.title, 300), one || {}, time(one?.lastVisit), one?.place || {});
    for (const one of Array.isArray(data.notes) ? data.notes : []) {
      if (!id.test(one?.articleId) || !text(one?.quote?.exact, 9999)) { odd++; continue; }
      const { conflict } = one, gone = conflict?.deleted === true, open = Boolean(conflict && typeof conflict.body === 'string' && (gone || conflict.body !== one.body));
      // Two versions nobody has decided about, or a deletion: that stays a question on the way in.
      if (open) two++;
      notes.push({ key: one.articleId, note: { id: crypto.randomUUID(), quote: { exact: one.quote.exact, prefix: text(one.quote.prefix, 200), suffix: text(one.quote.suffix, 200) }, body: text(one.body, 8000), at: time(one.updatedAt), ...(open ? { clash: { body: text(conflict!.body, 8000), at: time(conflict!.updatedAt), version: 0, ...(gone ? { gone: true as const } : {}) } } : {}) } });
    }
    for (const one of Array.isArray(data.practice) ? data.practice : []) if (id.test(one?.pathId) && typeof one?.chapterId === 'string' && one.done === true) practice.push(one); else odd++;
  } else if (data.version === 1 && data.entries && typeof data.entries === 'object' && !Array.isArray(data.entries)) {
    for (const [key, one] of Object.entries(data.entries)) add(key, '', one || {}, typeof one?.updatedAt === 'number' ? one.updatedAt : Date.now());
  } else throw new Error('kind');
  return { articles, notes, practice, odd, two };
}
type Kind = 'fresh' | 'same' | 'clash';
export const compareItem = (here: Item | undefined, one: Item): Kind => (!here ? 'fresh' : !here.saved && !here.read && !here.progress ? (one.saved || one.read || one.progress ? 'fresh' : 'same') : Boolean(here.saved) === Boolean(one.saved) && Boolean(here.read) === Boolean(one.read) && here.progress === one.progress ? 'same' : 'clash');
export const compareNote = (here: Note[], one: Note): Kind => { const same = here.filter((note) => note.quote.exact === one.quote.exact); return !same.length ? 'fresh' : same.some((note) => note.body === one.body) ? 'same' : 'clash'; };

export function importFile() {
  const pick = make('input');
  pick.type = 'file'; pick.accept = 'application/json,.json';
  pick.addEventListener('change', () => { const file = pick.files?.[0]; if (file) void preview(file); });
  pick.click();
}
export async function preview(file: File) {
  let found: ReturnType<typeof parse>;
  try { if (file.size > 20_000_000) throw new Error('size'); found = parse(await file.text()); } catch { say('无法导入：请选择从这里导出的 JSON 文件'); return; }
  if (isMember() && await join()) await joinNotes();
  const known = items(), marks = allNotes(), done = new Set((await routes().catch(() => [])).filter((one) => one.done).map((one) => one.pathId + one.chapterId));
  const count = (list: Kind[]) => (['fresh', 'same', 'clash'] as const).map((kind) => list.filter((one) => one === kind).length);
  const lines: [string, number[]][] = [['文章', count([...found.articles].map(([key, one]) => compareItem(known[key], one)))], ['批注', count(found.notes.map(({ key, note }) => compareNote(marks[key] || [], note)))]];
  if (found.practice.length) lines.push(['实践', count(found.practice.map((one) => (done.has(one.pathId + one.chapterId) ? 'same' : 'fresh')))]);
  const box = make('dialog', 'unsent-dialog import-box'), title = make('h2', '', '导入前看一眼'), table = make('table'), head = make('tr'), clash = lines.some(([, [, , n]]) => n > 0), nothing = !clash && lines.every(([, [n]]) => !n);
  title.id = 'import-title'; box.setAttribute('aria-labelledby', title.id);
  head.append(...['', '新增', '重复', '不一致'].map((name) => { const cell = make('th', '', name); cell.scope = 'col'; return cell; }));
  table.append(head, ...lines.map(([name, numbers]) => { const row = make('tr'), label = make('th', '', name); label.scope = 'row'; row.append(label, ...numbers.map((n) => make('td', '', String(n)))); return row; }));
  box.append(title, table);
  if (found.odd) box.append(make('p', '', `另有 ${found.odd} 条格式不对，不会导入。`));
  if (found.two) box.append(make('p', '', `有 ${found.two} 条批注在导出时还没选版本，或者已在另一台设备上删除。导入后照样等你选。`));
  if (nothing) box.append(make('p', '', '文件里的内容这里都有了，不需要导入。'));
  const group = make('fieldset');
  if (clash) {
    group.append(make('legend', '', '不一致的怎么办'), ...([['both', '合在一起：收藏和已读都保留，进度取较大的，批注两条都留'], ['keep', '保留现在的，只加新增'], ['file', '以文件里的为准']] as const).map(([value, name]) => { const label = make('label'), input = make('input'); input.type = 'radio'; input.name = 'clash'; input.value = value; input.checked = value === 'both'; label.append(input, make('span', '', name)); return label; }));
    box.append(group);
  }
  const actions = make('div', 'dialog-actions'), go = control('导入', 'button button-primary start', () => {
    go.disabled = true;
    const choice = (group.querySelector<HTMLInputElement>('input:checked')?.value || 'both') as Choice;
    void takeOver(found.articles, found.notes, choice).then(async (left) => {
      let missed = 0;
      for (const one of found.practice) if (!done.has(one.pathId + one.chapterId)) { const answer = await fetch(`/api/learning-paths/${one.pathId}/practice`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chapterId: one.chapterId, practiced: true }) }).catch(() => undefined); if (!answer?.ok) missed++; }
      box.close();
      say([left < 0 ? '没有导入，浏览器存不下' : left ? `已导入，还有 ${left} 项等待存到账号` : '已导入', missed ? `${missed} 项实践对应的路线已经不在` : ''].filter(Boolean).join('，'));
      if (left >= 0) dispatchEvent(new CustomEvent('asher:imported'));
    });
  });
  if (!nothing) actions.append(go);
  actions.append(control(nothing ? '好' : '取消', 'button', () => box.close()));
  box.append(actions); box.addEventListener('close', () => box.remove());
  document.body.append(box); box.showModal();
}
