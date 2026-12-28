import { draftSearchHref, resultExcerpt, withoutQuotes } from '../lib/search-preview';
import { displayMatches } from './search-highlight';
import { currentUser } from '../lib/session';
import { element, examplesRequested, makeCard, queryPublished, syncBookmarkButtons, usingExamples } from './shared';
import { readPlace, restorePlace, returning, savePlace, type ListPlace } from './list-place';
import type { DocumentList, DocumentSummary } from '../lib/documents';

type Topic = NonNullable<DocumentList['topics']>[number];

const query = document.querySelector<HTMLInputElement>('#article-query');
const topicsArea = document.getElementById('article-topics');
const chaptersArea = document.getElementById('article-chapters');
const chip = document.getElementById('article-filter');
const container = document.getElementById('article-results');
const count = document.getElementById('result-count');
const sort = document.querySelector<HTMLSelectElement>('#article-sort');
const workingLink = document.querySelector<HTMLAnchorElement>('#find-working-copies');
const empty = document.getElementById('article-empty');
let readOnly = false;
void currentUser().then(user => {
  readOnly = user?.role === 'reader';
  if (readOnly && empty && !empty.hidden) setEmpty(true, failed);
});
const reset = document.getElementById('reset-filters');
const unquote = document.getElementById('search-unquoted');
unquote?.addEventListener('click', () => {
  const bare = withoutQuotes(query?.value || '');
  if (!query || !bare) return;
  query.value = bare; void filter(); query.focus();
});
const more = document.querySelector<HTMLButtonElement>('#article-load-more');
const ORDERS = ['latest', 'chapter', 'chapter-desc'];
/** How much of this list was open, and which card was on screen, for coming back to it. */
const PLACE = 'asher-list-place-v1';
const cards = () => [...(container?.querySelectorAll<HTMLElement>('[data-article-card]') ?? [])];
const cardName = (card: HTMLElement) => card.dataset.articleCard || '';
/** The "返回文章" link returns to the list as well. */
const cameBack = () => returning() || /^\/articles\/[^/]+\/$/.test(document.referrer.startsWith(location.origin) ? new URL(document.referrer).pathname : '');
let tag = ''; let selectedCategory = ''; let series = ''; let topic = ''; let latest = false; let order = ''; let version = 0; let offset = 0; let total = 0;
/** Known after the first answer; a space without a directory has none. */
let topics: Topic[] = [];
let lastSection = '';
let failed = false;
let request: AbortController | undefined; let searchTimer: ReturnType<typeof setTimeout>;
function readURL() {
  const params = new URLSearchParams(location.search);
  if (query) query.value = params.get('q') || '';
  selectedCategory = params.get('category') || '';
  tag = params.get('tag') || '';
  series = params.get('series') || '';
  topic = params.get('topic') || '';
  latest = params.get('view') === 'latest';
  order = params.get('sort') || '';
  if (!ORDERS.includes(order)) order = '';
}
/** What the list does until another order is chosen. Only a choice that differs is kept in the address. */
const defaultOrder = () => query?.value.trim() ? '' : series || topic ? 'chapter' : 'latest';
const filtered = () => Boolean(query?.value.trim() || tag || selectedCategory || series);
/** The front of the list: every topic with a few articles, instead of all of them in one row. */
const atOverview = () => !filtered() && !topic && !latest && !examplesRequested();
function showOrder() {
  if (!sort) return;
  const relevance = sort.querySelector('option[value=""]');
  const searching = Boolean(query?.value.trim());
  if (searching && !relevance) sort.prepend(new Option('相关度', ''));
  if (!searching) relevance?.remove();
  sort.value = order || defaultOrder();
}
function writeURL() {
  const params = new URLSearchParams();
  if (query?.value.trim()) params.set('q', query.value.trim());
  if (tag) params.set('tag', tag);
  if (selectedCategory) params.set('category', selectedCategory);
  if (series) params.set('series', series);
  if (topic) params.set('topic', topic);
  if (latest) params.set('view', 'latest');
  if (order) params.set('sort', order);
  if (examplesRequested()) params.set('examples', '1');
  history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
}
const groupOf = (key: string) => topics.find(item => item.title === key || item.chapters.some(chapter => chapter.key === key));
function choice(label: string, current: boolean, choose: () => void) {
  const button = element('button', '', label); button.type = 'button';
  if (current) button.setAttribute('aria-current', 'true');
  button.addEventListener('click', () => { choose(); void filter(); });
  return button;
}
function showTopics() {
  if (topicsArea) {
    topicsArea.hidden = topics.length === 0;
    const front = !topic && !latest;
    const plain = () => { order = ''; tag = ''; selectedCategory = ''; series = ''; };
    topicsArea.replaceChildren(...(topics.length ? [
      choice('总览', front && !filtered(), () => { plain(); topic = ''; latest = false; if (query) query.value = ''; }),
      ...topics.map(item => choice(item.title, groupOf(topic) === item, () => { plain(); topic = item.title; latest = false; })),
      choice('最新', latest, () => { plain(); topic = ''; latest = true; }),
    ] : []));
  }
  const group = topic ? groupOf(topic) : undefined;
  if (chaptersArea) {
    chaptersArea.hidden = !group || group.chapters.length < 2;
    chaptersArea.replaceChildren(...(group ? group.chapters.map(chapter =>
      choice(chapter.title, topic === chapter.key, () => { topic = topic === chapter.key ? group.title : chapter.key; order = ''; })) : []));
  }
  if (chip) {
    const name = tag ? `标签：${tag}` : series ? `系列：${series}` : selectedCategory ? `分类：${selectedCategory}` : '';
    chip.hidden = !name; chip.textContent = `${name} ×`; chip.setAttribute('aria-label', `去掉${name}`);
  }
}
/** Rows in reading order stand under the section they belong to. */
function rowsOf(documents: DocumentSummary[], term: string): Node[] {
  const sectioned = Boolean(topic) && !term && (order || defaultOrder()).startsWith('chapter');
  return documents.flatMap(article => {
    const card = makeCard(article, false, false);
    if (term) {
      const title = card.querySelector<HTMLElement>('h3 a');
      const preview = card.querySelector<HTMLElement>('.card-content > p');
      if (title) displayMatches(title, article.title, term);
      if (preview) displayMatches(preview, resultExcerpt(article, term), term);
    }
    const place = article.place;
    if (!sectioned || !place || place.section === lastSection) return [card];
    lastSection = place.section;
    return [element('h2', 'list-section', topic === place.chapter ? place.sectionTitle : `${place.chapterTitle} · ${place.sectionTitle}`), card];
  });
}
function shelvesOf(documents: DocumentSummary[]): Node[] {
  return topics.map(item => {
    const shelf = element('section', 'shelf'), heading = element('h2'), chapters = element('p', 'shelf-chapters'), list = element('ol');
    const go = (key: string, label: string) => {
      const link = element('a', '', label); link.href = `/articles/?topic=${encodeURIComponent(key)}`;
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault(); topic = key; order = ''; void filter(); scrollTo({ top: 0, behavior: 'instant' });
      });
      return link;
    };
    heading.append(go(item.title, item.title));
    chapters.append(...item.chapters.map(chapter => go(chapter.key, chapter.title)));
    list.append(...documents.filter(article => article.place?.topic === item.title).map(article => {
      const row = element('li'), link = element('a', '', article.title); link.href = `/articles/${article.id}/`; row.append(link); return row;
    }));
    const more = go(item.title, '更多'); more.className = 'shelf-more'; more.setAttribute('aria-label', `${item.title}的更多文章`);
    shelf.append(heading, chapters, list, more);
    return shelf;
  });
}
function setEmpty(visible: boolean, error = false) {
  failed = error;
  if (!empty) return;
  empty.hidden = !visible;
  const narrowed = filtered() || Boolean(topic);
  const title = empty.querySelector('h2'); const hint = empty.querySelector('p');
  if (title) title.textContent = error ? '暂时无法读取文章' : narrowed ? '已发布文章中没有匹配项' : readOnly ? '还没有已发布文章' : '第一篇文档，等你写下';
  if (hint) hint.textContent = error ? '请检查连接后再试。已保存的文档不会因此丢失。' : narrowed ? '换一个关键词，或放下筛选条件，再探索一次。' : readOnly ? '空间发布新文章后会在这里显示。' : '在写作空间发布文章，或导入已有的 Markdown 文档。';
  if (reset) { reset.hidden = !narrowed && !error; reset.textContent = error ? '重新读取文章' : '清除搜索与筛选'; }
  const bare = error || !visible ? undefined : withoutQuotes(query?.value || '');
  if (unquote) { unquote.hidden = !bare; unquote.textContent = bare ? `去掉引号，搜 ${bare}` : ''; }
  const actions = empty.querySelector<HTMLElement>('.empty-writing-actions'); if (actions) actions.hidden = error || narrowed;
}
async function filter(write = true, append = false, place?: ListPlace) {
  if (write) writeURL();
  const term = query?.value.trim() || '';
  showTopics(); showOrder();
  const passages = document.querySelector<HTMLAnchorElement>('#find-passages');
  if (passages) { passages.hidden = !term; passages.href = `/search/?${new URLSearchParams({ q: term, ...(tag ? { tag } : {}), ...(selectedCategory ? { category: selectedCategory } : {}) })}`; }
  if (workingLink) { workingLink.hidden = !term; workingLink.href = draftSearchHref(term); }
  const current = ++version;
  request?.abort(); request = new AbortController();
  if (!append) offset = 0;
  if (more) more.disabled = true;
  container?.setAttribute('aria-busy', 'true');
  try {
    const front = atOverview();
    const data = await queryPublished(term, tag, selectedCategory, offset, Math.max(24, place?.count ?? 0), request.signal, series, order || defaultOrder(), topic, front);
    if (current !== version) return;
    topics = data.topics || [];
    showTopics();
    const shelves = front && topics.length > 0;
    if (!append) { container?.replaceChildren(); lastSection = ''; }
    container?.classList.toggle('shelves', shelves); container?.classList.toggle('is-rows', !shelves);
    const sortLabel = document.getElementById('sort-label'); if (sortLabel) sortLabel.hidden = shelves;
    document.querySelector('.list-summary')?.classList.toggle('is-quiet', shelves);
    container?.append(...(shelves ? shelvesOf(data.documents) : rowsOf(data.documents, term)));
    offset += data.documents.length; total = data.total;
    // A number only answers a question the reader has asked.
    if (count) count.textContent = filtered() ? `共 ${total} 篇文章${term ? ` · “${term}”` : ''}` : '';
    setEmpty(total === 0);
    if (more) { more.hidden = offset >= total; more.disabled = false; }
    const example = usingExamples();
    const disclaimer = document.getElementById('collection-disclaimer'); if (disclaimer) disclaimer.hidden = !example;
    const source = document.querySelector<HTMLAnchorElement>('#collection-source-link'); if (source && example) { source.textContent = '返回正式内容'; source.href = '/articles/'; }
    syncBookmarkButtons();
    container?.removeAttribute('aria-busy');
    if (place) {
      if (!restorePlace(place, cards(), cardName) && count) count.textContent += ' · 列表有更新，原来那篇已不在结果里';
    }
  } catch (error) {
    if (current !== version || error instanceof DOMException && error.name === 'AbortError') return;
    if (!append) container?.replaceChildren();
    if (count) count.textContent = '读取失败，请重试。';
    if (more) { more.disabled = false; more.hidden = true; }
    setEmpty(true, true);
    container?.removeAttribute('aria-busy');
  }
}
document.getElementById('article-search-form')?.addEventListener('submit', event => { event.preventDefault(); clearTimeout(searchTimer); void filter(); });
query?.addEventListener('input', () => { version++; request?.abort(); writeURL(); clearTimeout(searchTimer); searchTimer = setTimeout(() => void filter(false), 220); });
chip?.addEventListener('click', () => { tag = ''; series = ''; selectedCategory = ''; order = ''; void filter(); });
sort?.addEventListener('change', () => { order = sort.value === defaultOrder() ? '' : sort.value; void filter(); });
reset?.addEventListener('click', () => { if (failed) { void filter(false); return; } if (query) query.value = ''; selectedCategory = ''; tag = ''; series = ''; topic = ''; order = ''; void filter(); query?.focus(); });
more?.addEventListener('click', () => void filter(false, true));
window.addEventListener('popstate', () => { readURL(); void filter(false); });
window.addEventListener('pageshow', event => { if (event.persisted) { readURL(); void filter(false, false, readPlace(PLACE)); } });
window.addEventListener('pagehide', () => savePlace(PLACE, cards(), cardName, offset > 24));
if (cameBack()) history.scrollRestoration = 'manual';
readURL(); void filter(false, false, cameBack() ? readPlace(PLACE) : undefined);
