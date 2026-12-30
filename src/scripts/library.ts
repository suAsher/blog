import { atEnd } from '../lib/daily';
import { readPlace, restorePlace, returning, savePlace } from './list-place';
import { allNotes, before, join, joinNotes, passOver, takeIn } from '../public-reader/own/shelf';
import { exportAll, preview } from '../public-reader/own/backup';
import { chooser, merging } from '../public-reader/own/clash';
import { DRAFTS } from '../reader-kit/owner';
import { refreshReadingState } from './reading-sync';
import { parseState } from '../lib/storage';
import { getState, loadLibraryIndex, makeCard, replaceState, syncBookmarkButtons, toast, element } from './shared';

type Tab = 'bookmarked' | 'continue' | 'read' | 'notes';
const readTab = (): Tab => {
  const value = new URLSearchParams(location.search).get('tab');
  return value === 'continue' || value === 'read' || value === 'notes' ? value : 'bookmarked';
};
/** The open shelf is part of the address, so reloading or coming back stays on it. */
let tab = readTab();
const PLACE = 'asher-library-place-v1';
const cards = () => [...(area?.querySelectorAll<HTMLElement>('[data-article-card]') ?? [])];
const cardName = (card: HTMLElement) => card.dataset.articleCard || '';
let place = returning() ? readPlace(PLACE) : undefined;
if (place) history.scrollRestoration = 'manual';
const others = document.getElementById('library-empty-continue');
const area = document.getElementById('library-results');
const empty = document.getElementById('library-empty');
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-library-tab]')];
/** Every mark of this account, with the article it stands in. */
function renderNotes(articles: Awaited<ReturnType<typeof loadLibraryIndex>>) {
  const titles = new Map(articles.map(article => [article.id, article.title])), all = Object.entries(allNotes()).flatMap(([id, list]) => titles.has(id) ? list.map(note => ({ id, note })) : []).sort((a, b) => Number(Boolean(b.note.clash)) - Number(Boolean(a.note.clash)) || b.note.at - a.note.at);
  area?.replaceChildren(...all.map(({ id, note }) => {
    const card = element('article', 'library-note'), quote = element('blockquote', '', note.quote.exact.slice(0, 200)), link = element('a', '', titles.get(id)!);
    link.href = `/articles/${id}/${note.remote ? `#annotation-${note.id}` : ''}`;
    // Two versions are settled right here, whether or not the article is a public one.
    if (note.clash) { card.classList.add('is-clash'); card.append(quote, chooser(id, note, note.clash, () => { card.remove(); void renderLibrary(); }), link); }
    else card.append(quote, ...(note.body ? [element('p', '', note.body)] : []), link);
    return card;
  }));
  let drafts: { document: string; body: string; quote: { exact: string } }[] = [];
  try { drafts = Object.values(JSON.parse(localStorage.getItem(DRAFTS) || '{}')); } catch { /* There are none. */ }
  area?.prepend(...drafts.filter(draft => titles.has(draft.document)).map(draft => {
    const card = element('article', 'library-note is-draft'), link = element('a', '', `接着写 · ${titles.get(draft.document)!}`);
    link.href = `/articles/${draft.document}/#annotations`;
    card.append(element('strong', '', '还没写完的批注'), element('blockquote', '', draft.quote.exact.slice(0, 200)), element('p', '', draft.body), link);
    return card;
  }));
  if (empty) empty.hidden = all.length + drafts.length > 0;
  const title = empty?.querySelector('h2'), hint = empty?.querySelector('p');
  if (title) title.textContent = '还没有批注'; if (hint) hint.textContent = '读文章时选中一句话，就能高亮它，或者在旁边记一句。';
  if (others) others.hidden = true;
}
/** What was read here before signing in is offered once, never taken by itself. */
function offerBefore() {
  const box = document.getElementById('library-before'), old = before();
  if (!box) return;
  box.hidden = !old;
  if (!old) return;
  const what = [old.read ? `读过 ${old.read} 篇` : '', old.saved ? `收藏 ${old.saved} 篇` : '', old.notes ? `批注 ${old.notes} 条` : ''].filter(Boolean).join('，');
  const take = element('button', 'button button-primary', '并入我的账号'), leave = element('button', 'quiet-link', '不是我的');
  take.type = leave.type = 'button';
  take.addEventListener('click', async () => { take.disabled = true; const left = await takeIn(); toast(left < 0 ? '没有并入，记录还在原处。' : left ? '已并入，还有几项等联网后存上。' : '已并入你的账号。'); if (left >= 0) location.reload(); else take.disabled = false; });
  leave.addEventListener('click', () => { passOver(); offerBefore(); });
  box.replaceChildren(element('p', '', `登录之前，这个浏览器里留下过记录：${what}。是你的吗？`), take, leave);
}
async function renderLibrary() {
  try {
    const articles = await loadLibraryIndex();
    if (tab === 'notes' && area && merging(area)) return; // the words being put together stay where they are
    if (tab === 'notes') { renderNotes(articles); return; }
    const state = getState();
    const on = (shelf: Tab) => articles.filter(a => {
      const entry = state[a.id];
      return entry && (shelf === 'continue' ? entry.progress > 0 && !entry.read : shelf === 'read' ? entry.read : entry.bookmarked);
    });
    const selected = on(tab).sort((a, b) =>
      (tab === 'continue' ? Number(atEnd(state[a.id].progress)) - Number(atEnd(state[b.id].progress)) : 0) ||
      state[b.id].updatedAt - state[a.id].updatedAt);
    area?.replaceChildren(...selected.map(a => makeCard(a, tab === 'continue')));
    if (empty) empty.hidden = selected.length > 0;
    const title = empty?.querySelector('h2'); const hint = empty?.querySelector('p');
    if (title) title.textContent = tab === 'continue' ? '下一次阅读，从这里继续' : tab === 'read' ? '每一次读完，都算一次成长' : '还没有收藏文章';
    if (hint) hint.textContent = tab === 'continue' ? '打开文章开始阅读，进度会自动记录。' : tab === 'read' ? '滚到文末不会自动算读完。在文末点「确认读完」，就能在这里回顾。' : '点击文章上的收藏图标，把值得重读的内容留在这里。';
    const unfinished = tab === 'continue' || selected.length ? 0 : on('continue').length;
    if (others) { others.hidden = !unfinished; others.textContent = `继续阅读 ${unfinished} 篇`; }
    syncBookmarkButtons();
    if (place) restorePlace(place, cards(), cardName);
    place = undefined;
  } catch {
    area?.replaceChildren(element('p', 'search-hint', '文章索引加载失败，请刷新重试。你的本地阅读记录仍然保留。'));
    if (empty) empty.hidden = true;
  }
}
function showTab(next: Tab) {
  tab = next;
  tabs.forEach(button => { const active = button.dataset.libraryTab === tab; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
}
function openTab(next: Tab) {
  showTab(next);
  history.replaceState(null, '', tab === 'bookmarked' ? '/library/' : `/library/?tab=${tab}`);
  void renderLibrary();
}
tabs.forEach(button => button.addEventListener('click', () => openTab(button.dataset.libraryTab as Tab)));
others?.addEventListener('click', () => { openTab('continue'); tabs.find(button => button.dataset.libraryTab === 'continue')?.focus(); });
window.addEventListener('pagehide', () => savePlace(PLACE, cards(), cardName));
document.getElementById('export-reading')?.addEventListener('click', () => {
  const data = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), entries: getState() }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `asher-reading-${new Date().toISOString().slice(0,10)}.json`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('已导出阅读进度，不含批注、专题路线和实践。');
});
/** Examples are kept by this browser only, under names of their own; a file from
 * here may hold some beside the articles of the account. */
async function takeFile(file: File) {
  let kept = {}, articles = true;
  try {
    const data = file.size > 2_000_000 ? undefined : JSON.parse(await file.text()), entries = data?.version === 1 ? data.entries ?? {} : {};
    const names = Object.keys(entries).filter(name => !/^[0-9a-f]{32}$/.test(name));
    kept = parseState(JSON.stringify(Object.fromEntries(names.map(name => [name, entries[name]]))));
    articles = names.length !== Object.keys(entries).length || !names.length;
  } catch { /* The preview says what is wrong with it. */ }
  if (Object.keys(kept).length) replaceState({ ...getState(), ...kept });
  if (articles) await preview(file); else toast(`已导入 ${Object.keys(kept).length} 条示例文章的记录。`);
}
document.getElementById('export-all')?.addEventListener('click', () => void exportAll());
document.getElementById('import-reading')?.addEventListener('change', event => {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  if (file) void takeFile(file);
  input.value = '';
});
// Taken in by the account; this page then shows what the account has.
window.addEventListener('asher:imported', () => { void refreshReadingState(); void renderLibrary(); });
window.addEventListener('asher:shelf', () => { if (tab === 'notes') void renderLibrary(); });
document.addEventListener('reading:change', renderLibrary);
showTab(tab);
void renderLibrary();
void join().then(joined => { if (!joined) return; offerBefore(); void joinNotes().then(() => { if (tab === 'notes') void renderLibrary(); }); });
